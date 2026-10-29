#!/usr/bin/env python3
"""Complete official ChatGPT OAuth locally and import credentials securely.

The authorization callback must remain on 127.0.0.1.  A short-lived,
single-use CommonRoom import code binds the resulting credentials to the user
who clicked Connect ChatGPT on their self-hosted server.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import secrets
import threading
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
import jwt

AUTHORIZATION_ENDPOINT = "https://auth.openai.com/api/accounts/authorize"
TOKEN_ENDPOINT = "https://auth.openai.com/api/accounts/oauth/token"
DISCOVERY_ENDPOINT = "https://auth.openai.com/.well-known/openid-configuration"
RESOURCE = "https://api.openai.com/v1"
SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"


def b64url(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).decode().rstrip("=")


def authorization_params(*, redirect_uri: str, host_id: str, state: str, nonce: str, verifier: str, client_id: str | None) -> dict[str, str]:
    params = {
        "client_id": client_id or "dynamic_agent_client", "response_type":"code", "redirect_uri":redirect_uri,
        "scope":SCOPES, "resource":RESOURCE, "state":state, "nonce":nonce,
        "code_challenge":b64url(hashlib.sha256(verifier.encode()).digest()), "code_challenge_method":"S256", "ext_agent_host_id":host_id,
    }
    if not client_id:
        params["agent_name_hint"] = "CommonRoom"
    return params


def verify_id_token(client: httpx.Client, token: str, client_id: str, nonce: str) -> dict:
    metadata = client.get(DISCOVERY_ENDPOINT).raise_for_status().json()
    jwks_uri=metadata["jwks_uri"]; parsed=urllib.parse.urlparse(jwks_uri)
    if parsed.scheme!="https" or not parsed.hostname or not (parsed.hostname=="openai.com" or parsed.hostname.endswith(".openai.com")):
        raise RuntimeError("OpenAI discovery returned a non-OpenAI JWKS endpoint")
    keys = client.get(jwks_uri).raise_for_status().json()["keys"]
    header = jwt.get_unverified_header(token)
    key_data = next((item for item in keys if item.get("kid") == header.get("kid")), None)
    if not key_data:
        raise RuntimeError("OpenAI identity signing key was not found")
    algorithm=header.get("alg"); supported=metadata.get("id_token_signing_alg_values_supported",["RS256"])
    if algorithm not in supported or algorithm not in {"RS256","RS384","RS512","ES256","ES384","ES512"}:
        raise RuntimeError("OpenAI identity token used an unsupported signing algorithm")
    claims = jwt.decode(token, jwt.PyJWK.from_dict(key_data).key, algorithms=[algorithm], audience=client_id, issuer=metadata["issuer"], options={"require":["exp","iat","iss","aud","sub"]})
    if claims.get("nonce") != nonce:
        raise RuntimeError("OAuth nonce mismatch")
    return claims


def main() -> int:
    parser = argparse.ArgumentParser(description="Connect a ChatGPT account to a self-hosted CommonRoom")
    parser.add_argument("--server", required=True, help="CommonRoom API base, for example https://commonroom.example/api")
    parser.add_argument("--code", required=True, help="Short-lived one-time import code from CommonRoom")
    args = parser.parse_args()
    base = args.server.rstrip("/")
    parsed_server=urllib.parse.urlparse(base)
    loopback=parsed_server.hostname in {"127.0.0.1","localhost"}
    if (parsed_server.scheme!="https" and not (loopback and parsed_server.scheme=="http")) or parsed_server.username or parsed_server.password or parsed_server.query or parsed_server.fragment:
        raise RuntimeError("--server must be an HTTPS CommonRoom API URL (HTTP is allowed only for local development)")
    with httpx.Client(timeout=30, follow_redirects=False) as client:
        bootstrap = client.post(f"{base}/model-connections/chatgpt/bootstrap", json={"import_code": args.code})
        bootstrap.raise_for_status()
        config = bootstrap.json()
        state, nonce = secrets.token_urlsafe(32), config["nonce"]
        verifier = secrets.token_urlsafe(64)
        result: dict[str, str] = {}
        event = threading.Event()

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                parsed=urllib.parse.urlparse(self.path)
                if parsed.path != "/auth/callback":
                    self.send_error(404); return
                query = urllib.parse.parse_qs(parsed.query)
                result.update({key: values[0] for key, values in query.items() if values})
                ok = result.get("state") == state and bool(result.get("code")) and not result.get("error")
                body = b"ChatGPT connected. You can close this window." if ok else b"ChatGPT connection failed. Return to the terminal."
                self.send_response(200 if ok else 400); self.send_header("Content-Type", "text/plain; charset=utf-8"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
                event.set()
            def log_message(self, *_args):
                return

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        redirect_uri = f"http://127.0.0.1:{server.server_port}/auth/callback"
        thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
        existing_client_id = config.get("client_id")
        params = authorization_params(redirect_uri=redirect_uri,host_id=config["host_id"],state=state,nonce=nonce,verifier=verifier,client_id=existing_client_id)
        url = AUTHORIZATION_ENDPOINT + "?" + urllib.parse.urlencode(params)
        print("Opening the official ChatGPT authorization page in your browser…")
        if not webbrowser.open(url):
            print(url)
        if not event.wait(300):
            server.shutdown(); raise RuntimeError("Timed out waiting for the local OAuth callback")
        server.shutdown()
        if result.get("state") != state:
            raise RuntimeError("OAuth state mismatch")
        if result.get("error"):
            raise RuntimeError(f"ChatGPT authorization failed: {result['error']}")
        issued_client_id = result.get("client_id") or existing_client_id
        if not issued_client_id:
            raise RuntimeError("Initial ChatGPT registration did not return an issued client ID")
        if existing_client_id and issued_client_id != existing_client_id:
            raise RuntimeError("ChatGPT returned a different client ID for this connection")
        token_response = client.post(TOKEN_ENDPOINT, data={
            "grant_type":"authorization_code", "client_id":issued_client_id, "code":result["code"],
            "code_verifier":verifier, "redirect_uri":redirect_uri, "resource":RESOURCE,
        })
        token_response.raise_for_status(); tokens = token_response.json()
        verify_id_token(client, tokens["id_token"], issued_client_id, nonce)
        scopes = str(tokens.get("scope") or SCOPES).split()
        imported = client.post(f"{base}/model-connections/chatgpt/import", json={
            "import_code":args.code, "client_id":issued_client_id, "access_token":tokens["access_token"],
            "refresh_token":tokens["refresh_token"], "id_token":tokens["id_token"], "scopes":scopes,
            "expires_in":int(tokens.get("expires_in",3600)), "earliest_refresh_at":tokens.get("earliest_refresh_at"), "nonce":nonce,
        })
        imported.raise_for_status()
        print("ChatGPT is connected to your CommonRoom account. The one-time import code is now invalid.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
