"""F-21 regression: ChatGPT credential import must not trust caller scopes.

The import endpoint used to store the caller-supplied ``scopes`` array
verbatim, so an import-code holder could claim the REQUIRED_SCOPE grant
(``chatgpt.tokens.use.direct``) and pass the local scope gate without
OpenAI ever granting it. The fix stores no scope at import (fail-closed)
and only populates scopes from the provider-verified refresh response.

Covered here (E2E cannot forge a valid ID token, so this lives in pytest):
1. Importing with the required scope in the request body still stores
   ``scopes == []`` and reports ``scope_authorized == False``.
2. Creating a ``chatgpt_subscription`` agent then fails with 409.
3. A refresh whose response carries the scope fills ``scopes`` in, and
   agent creation then succeeds with 201.
4. A refresh whose response carries no scope still fails closed with
   403 and leaves ``scopes == []`` (agent creation stays 409).
"""

import asyncio

import pytest

from hearthroom import main as main_module
from hearthroom.chatgpt_subscription import (
    REQUIRED_SCOPE,
    ChatGPTOAuthError,
    access_token_for,
)
from hearthroom.db import SessionLocal
from hearthroom.models import ChatGPTConnection

from .conftest import auth, reg


def _enable_chatgpt_oauth(monkeypatch):
    monkeypatch.setattr(
        main_module.settings, "chatgpt_subscription_oauth_enabled", True
    )
    monkeypatch.setattr(
        main_module.settings,
        "chatgpt_subscription_host_id",
        "urn:uuid:00000000-0000-0000-0000-000000000000",
    )

    async def fake_validate(id_token, client_id, nonce=None, client=None):
        return {"sub": "f21-subject", "email": "f21@example.com"}

    monkeypatch.setattr(main_module, "validate_id_token", fake_validate)


def _import_with_claimed_scope(client, user):
    """Run connect + bootstrap + import; returns the stored connection."""
    r = client.post("/model-connections/chatgpt/connect", headers=auth(user))
    assert r.status_code == 200, r.text
    import_code = r.json()["import_code"]
    r = client.post(
        "/model-connections/chatgpt/bootstrap",
        headers=auth(user),
        json={"import_code": import_code},
    )
    assert r.status_code == 200, r.text
    nonce = r.json()["nonce"]
    r = client.post(
        "/model-connections/chatgpt/import",
        headers=auth(user),
        json={
            "import_code": import_code,
            "client_id": "f21-client",
            "access_token": "f21-access-token-0000000001",
            "refresh_token": "f21-refresh-token-000000001",
            "id_token": "f21-id-token-00000000001",
            # Caller-asserted grant: the server must ignore this.
            "scopes": [REQUIRED_SCOPE, "openid"],
            "expires_in": 60,
            "earliest_refresh_at": None,
            "nonce": nonce,
        },
    )
    assert r.status_code == 200, r.text
    assert r.json()["scope_authorized"] is False
    with SessionLocal() as db:
        conn = (
            db.query(ChatGPTConnection)
            .filter_by(client_id="f21-client")
            .first()
        )
        assert conn is not None
        assert conn.scopes == []
        return conn.id


def _stored_scopes(connection_id):
    with SessionLocal() as db:
        conn = db.get(ChatGPTConnection, connection_id)
        return list(conn.scopes or [])


class _RefreshResponse:
    is_error = False

    def __init__(self, payload):
        self._payload = payload

    def json(self):
        return dict(self._payload)


class _RefreshClient:
    def __init__(self, payload):
        self._payload = payload

    async def post(self, *args, **kwargs):
        return _RefreshResponse(self._payload)


def _refresh(connection_id, payload):
    with SessionLocal() as db:
        conn = db.get(ChatGPTConnection, connection_id)
        return asyncio.run(
            access_token_for(db, conn, client=_RefreshClient(payload))
        )


def test_import_stores_no_scopes_and_refresh_fills_them(client, monkeypatch):
    _enable_chatgpt_oauth(monkeypatch)
    user = reg(client, "f21@example.com", "F21")
    connection_id = _import_with_claimed_scope(client, user)

    # No verified grant yet: agent creation must fail closed.
    r = client.post(
        "/agents",
        headers=auth(user),
        json={
            "name": "F21Helper",
            "provider": "chatgpt_subscription",
            "model": "gpt-5",
        },
    )
    assert r.status_code == 409, r.text

    # Provider-verified refresh carrying the scope fills it in.
    token = _refresh(
        connection_id,
        {
            "access_token": "f21-access-2",
            "refresh_token": "f21-refresh-2",
            "expires_in": 3600,
            "scope": "openid profile " + REQUIRED_SCOPE,
        },
    )
    assert token == "f21-access-2"
    assert REQUIRED_SCOPE in _stored_scopes(connection_id)

    r = client.post(
        "/agents",
        headers=auth(user),
        json={
            "name": "F21Helper",
            "provider": "chatgpt_subscription",
            "model": "gpt-5",
        },
    )
    assert r.status_code == 201, r.text


def test_refresh_without_scope_still_fails_closed(client, monkeypatch):
    _enable_chatgpt_oauth(monkeypatch)
    user = reg(client, "f21b@example.com", "F21B")
    connection_id = _import_with_claimed_scope(client, user)

    # Refresh response with no scope field: the post-refresh gate must
    # still refuse, and the stored scopes must stay empty.
    with pytest.raises(ChatGPTOAuthError) as excinfo:
        _refresh(
            connection_id,
            {
                "access_token": "f21-access-3",
                "refresh_token": "f21-refresh-3",
                "expires_in": 3600,
            },
        )
    assert excinfo.value.status_code == 403
    assert _stored_scopes(connection_id) == []

    r = client.post(
        "/agents",
        headers=auth(user),
        json={
            "name": "F21Helper",
            "provider": "chatgpt_subscription",
            "model": "gpt-5",
        },
    )
    assert r.status_code == 409, r.text
