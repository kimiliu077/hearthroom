import asyncio
import importlib.util
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest

from hearthroom import chatgpt_subscription, main
from hearthroom.chatgpt_subscription import REQUIRED_SCOPE, ChatGPTOAuthError, access_token_for, decrypt, discover_models, encrypt
from hearthroom.db import SessionLocal
from hearthroom.models import Agent, ChatGPTConnection
from packages.agent_adapters import providers
from .conftest import auth, reg


def load_helper():
    path=Path(__file__).parents[3]/"scripts"/"connect-chatgpt.py"
    spec=importlib.util.spec_from_file_location("connect_chatgpt",path); module=importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


def test_dynamic_registration_uses_pkce_loopback_and_stable_host():
    helper=load_helper()
    params=helper.authorization_params(redirect_uri="http://127.0.0.1:43123/auth/callback",host_id="urn:uuid:test-host",state="state",nonce="nonce",verifier="verifier",client_id=None)
    assert params["client_id"]=="dynamic_agent_client"
    assert params["agent_name_hint"]=="Hearthroom"
    assert params["code_challenge_method"]=="S256"
    assert params["redirect_uri"].startswith("http://127.0.0.1:")
    returning=helper.authorization_params(redirect_uri=params["redirect_uri"],host_id=params["ext_agent_host_id"],state="new",nonce="new",verifier="new",client_id="issued-client")
    assert returning["client_id"]=="issued-client"
    assert "agent_name_hint" not in returning


def test_subscription_adapter_streams_with_only_supported_preview_fields(monkeypatch):
    captured={}
    class Response:
        is_error=False
        async def __aenter__(self): return self
        async def __aexit__(self,*args): return False
        async def aiter_lines(self):
            yield 'data: {"type":"response.output_text.delta","delta":"Hello"}'
            yield 'data: {"type":"response.output_text.delta","delta":" world"}'
            yield 'data: {"type":"response.completed","response":{"status":"completed"}}'
    class Client:
        async def __aenter__(self): return self
        async def __aexit__(self,*args): return False
        def stream(self,method,url,headers,json): captured.update(method=method,url=url,headers=headers,payload=json); return Response()
    monkeypatch.setattr(providers.httpx,"AsyncClient",lambda **kwargs:Client())
    chunks=[]
    async def on_chunk(value): chunks.append(value)
    agent=SimpleNamespace(model="chat-model",system_instructions="Be helpful",max_output_tokens=999,temperature=1,name="Nomi")
    text=asyncio.run(providers.ChatGPTSubscriptionAdapter().generate(agent=agent,messages=[{"role":"user","content":"Hi"}],memories=[],api_key="oauth-token",on_chunk=on_chunk))
    assert text=="Hello world" and chunks==["Hello","Hello world"]
    assert captured["url"]=="https://api.openai.com/v1/responses"
    assert captured["payload"]["model"]=="chat-model" and captured["payload"]["input"]==[{"role":"user","content":"Hi"}]
    assert captured["payload"]["stream"] is True and captured["payload"]["store"] is False
    assert captured["payload"]["instructions"].startswith("Be helpful")
    assert not ({"temperature","max_output_tokens","previous_response_id"}&captured["payload"].keys())


def test_subscription_adapter_rejects_stream_without_completed(monkeypatch):
    class Response:
        is_error=False
        async def __aenter__(self): return self
        async def __aexit__(self,*args): return False
        async def aiter_lines(self): yield 'data: {"type":"response.output_text.delta","delta":"partial"}'
    class Client:
        async def __aenter__(self): return self
        async def __aexit__(self,*args): return False
        def stream(self,*args,**kwargs): return Response()
    monkeypatch.setattr(providers.httpx,"AsyncClient",lambda **kwargs:Client())
    agent=SimpleNamespace(model="m",system_instructions="x",max_output_tokens=1,temperature=0,name="a")
    with pytest.raises(providers.ProviderError,match="response.completed"):
        asyncio.run(providers.ChatGPTSubscriptionAdapter().generate(agent=agent,messages=[],memories=[],api_key="token"))


def test_subscription_quota_error_is_actionable(monkeypatch):
    class Response:
        is_error=True; status_code=429
        async def __aenter__(self): return self
        async def __aexit__(self,*args): return False
        async def aread(self): return b'{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}'
    class Client:
        async def __aenter__(self): return self
        async def __aexit__(self,*args): return False
        def stream(self,*args,**kwargs): return Response()
    monkeypatch.setattr(providers.httpx,"AsyncClient",lambda **kwargs:Client())
    agent=SimpleNamespace(model="m",system_instructions="x",max_output_tokens=1,temperature=0,name="a")
    with pytest.raises(providers.ProviderError,match="Settings → Usage"):
        asyncio.run(providers.ChatGPTSubscriptionAdapter().generate(agent=agent,messages=[],memories=[],api_key="token"))


class FakeDB:
    def __init__(self): self.commits=0; self.rollbacks=0
    def commit(self): self.commits+=1
    def rollback(self): self.rollbacks+=1


def connection(**changes):
    values=dict(status="connected",scopes=[REQUIRED_SCOPE],expires_at=datetime.now(timezone.utc)-timedelta(seconds=1),earliest_refresh_at=None,encrypted_access_token=encrypt("old-access"),encrypted_refresh_token=encrypt("old-refresh"),encrypted_id_token=encrypt("old-id"),client_id="client",last_error_code=None)
    values.update(changes); return SimpleNamespace(**values)


def test_refresh_rotates_tokens_atomically():
    class Response:
        is_error=False
        def json(self): return {"access_token":"new-access","refresh_token":"new-refresh","expires_in":3600,"scope":REQUIRED_SCOPE}
    class Client:
        async def post(self,*args,**kwargs): self.data=kwargs["data"]; return Response()
    db=FakeDB(); row=connection(); client=Client()
    assert asyncio.run(access_token_for(db,row,client=client))=="new-access"
    assert client.data["resource"]=="https://api.openai.com/v1"
    assert decrypt(row.encrypted_refresh_token)=="new-refresh"
    assert row.status=="connected" and db.commits==1


def test_terminal_refresh_error_clears_unusable_tokens():
    class Response:
        is_error=True; status_code=400
        def json(self): return {"error":"refresh_token_reused"}
    class Client:
        async def post(self,*args,**kwargs): return Response()
    db=FakeDB(); row=connection()
    with pytest.raises(ChatGPTOAuthError) as error: asyncio.run(access_token_for(db,row,client=Client()))
    assert error.value.status_code==401 and row.status=="reconnect_required"
    assert row.encrypted_access_token is None and row.encrypted_refresh_token is None


def test_refresh_rejects_changed_chatgpt_identity(monkeypatch):
    class Response:
        is_error=False
        def json(self): return {"access_token":"new-access","refresh_token":"new-refresh","id_token":"new-id","expires_in":3600,"scope":REQUIRED_SCOPE}
    class Client:
        async def post(self,*args,**kwargs): return Response()
    async def changed_identity(*_args,**_kwargs): return {"sub":"different-owner"}
    monkeypatch.setattr(chatgpt_subscription,"validate_id_token",changed_identity)
    db=FakeDB(); row=connection(encrypted_identity_subject=encrypt("original-owner"))
    with pytest.raises(ChatGPTOAuthError,match="identity changed"):
        asyncio.run(access_token_for(db,row,client=Client()))
    assert row.status=="reconnect_required"
    assert row.encrypted_access_token is None and row.encrypted_refresh_token is None


def test_model_discovery_filters_hidden_models():
    class Response:
        is_error=False
        def json(self): return {"models":[{"slug":"visible","display_name":"Visible","visibility":"list"},{"slug":"hidden","visibility":"hidden"}]}
    class Client:
        async def get(self,*args,**kwargs): return Response()
    assert asyncio.run(discover_models("token",client=Client()))==[{"id":"visible","name":"Visible"}]


def test_oauth_import_and_agents_are_isolated_per_hearthroom_user(client,monkeypatch):
    monkeypatch.setattr(main.settings,"chatgpt_subscription_oauth_enabled",True)
    monkeypatch.setattr(main.settings,"chatgpt_subscription_deployment_mode","self_hosted_vm")
    monkeypatch.setattr(main.settings,"chatgpt_subscription_host_id","urn:uuid:test-host")
    async def claims(_token,_client_id,_nonce): return {"sub":"chatgpt-owner-a","email":"a@example.com"}
    monkeypatch.setattr(main,"validate_id_token",claims)
    first=reg(client,"first@example.com","First"); second=reg(client,"second@example.com","Second")
    started=client.post("/model-connections/chatgpt/connect",headers=auth(first),json={}); assert started.status_code==200
    code=started.json()["import_code"]
    client.cookies.clear()  # The local helper is not a browser cookie client.
    nonce=client.post("/model-connections/chatgpt/bootstrap",json={"import_code":code}).json()["nonce"]
    imported=client.post("/model-connections/chatgpt/import",json={"import_code":code,"client_id":"issued","access_token":"a"*30,"refresh_token":"r"*30,"id_token":"i"*30,"scopes":[REQUIRED_SCOPE],"expires_in":3600,"nonce":nonce})
    assert imported.status_code==200 and imported.json()["connected"] is True
    # F-21 intentional change: import stores no scopes (fail-closed), so the
    # caller-claimed REQUIRED_SCOPE in the import body does not authorize
    # agent creation until a provider-verified refresh fills scopes in.
    assert imported.json()["scope_authorized"] is False
    assert client.get("/model-connections/chatgpt",headers=auth(first)).json()["connected"] is True
    assert client.get("/model-connections/chatgpt",headers=auth(second)).json()["connected"] is False
    assert client.get("/model-connections/chatgpt",headers=auth(first)).json()["scope_authorized"] is False
    blocked=client.post("/agents",headers=auth(first),json={"name":"TooSoon","provider":"chatgpt_subscription","model":"visible"})
    assert blocked.status_code==409
    # Listing models triggers a provider-verified refresh; the mocked
    # refresh response carries the scope, which fills the stored scopes in.
    class RefreshResponse:
        is_error=False
        def json(self): return {"access_token":"a"*30,"refresh_token":"r"*30,"expires_in":3600,"scope":REQUIRED_SCOPE}
    class ModelsResponse:
        is_error=False
        def json(self): return {"models":[{"slug":"visible","display_name":"Visible","visibility":"list"}]}
    class ChatGPTClient:
        async def post(self,*args,**kwargs): return RefreshResponse()
        async def get(self,*args,**kwargs): return ModelsResponse()
        async def aclose(self): return None
    monkeypatch.setattr(chatgpt_subscription.httpx,"AsyncClient",lambda **kwargs:ChatGPTClient())
    models=client.get("/model-connections/chatgpt/models",headers=auth(first))
    assert models.status_code==200 and models.json()["models"]==[{"id":"visible","name":"Visible"}]
    assert client.get("/model-connections/chatgpt",headers=auth(first)).json()["scope_authorized"] is True
    own=client.post("/agents",headers=auth(first),json={"name":"Nomi","provider":"chatgpt_subscription","model":"visible"})
    paid_fallback=client.post("/agents",headers=auth(first),json={"name":"Bad","provider":"chatgpt_subscription","model":"visible","api_key":"sk-never"})
    other=client.post("/agents",headers=auth(second),json={"name":"Other","provider":"chatgpt_subscription","model":"visible"})
    assert own.status_code==201
    assert paid_fallback.status_code==422
    assert client.patch(f"/agents/{own.json()['id']}",headers=auth(first),json={"api_key":"sk-never"}).status_code==422
    assert other.status_code==409
    with SessionLocal() as db:
        agent=db.get(Agent,own.json()["id"])
        assert asyncio.run(main.provider_credential(db,agent))=="a"*30
    assert client.post("/model-connections/chatgpt/import",json={"import_code":code,"client_id":"issued","access_token":"x"*30,"refresh_token":"y"*30,"id_token":"z"*30,"scopes":[REQUIRED_SCOPE],"expires_in":3600,"nonce":"q"*20}).status_code==403
    async def revoked(_connection): return None
    cancelled=[]
    monkeypatch.setattr(main,"revoke_connection",revoked)
    monkeypatch.setattr(main,"cancel_generations_for_agents",lambda agent_ids:cancelled.append(agent_ids))
    assert client.delete("/model-connections/chatgpt",headers=auth(first)).json()["revocation_confirmed"] is True
    assert cancelled==[{own.json()["id"]}]
    assert client.get("/model-connections/chatgpt",headers=auth(first)).json()["status"]=="disconnected"
    assert client.get("/model-connections/chatgpt",headers=auth(second)).json()["status"]=="not_connected"
