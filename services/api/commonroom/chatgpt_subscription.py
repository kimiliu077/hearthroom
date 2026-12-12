"""Official Sign in with ChatGPT credential lifecycle for CommonRoom.

OAuth authorization is intentionally completed by the local helper because the
preview requires a 127.0.0.1 loopback redirect.  This module validates imported
OIDC tokens, keeps rotated refresh tokens encrypted, and never falls back to an
API key.
"""
from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

import httpx
import jwt
from sqlalchemy.orm import Session

from .models import ChatGPTConnection
from .security import cipher

AUTHORIZATION_ENDPOINT = "https://auth.openai.com/api/accounts/authorize"
TOKEN_ENDPOINT = "https://auth.openai.com/api/accounts/oauth/token"
OIDC_DISCOVERY_ENDPOINT = "https://auth.openai.com/.well-known/openid-configuration"
API_RESOURCE = "https://api.openai.com/v1"
MODELS_ENDPOINT = f"{API_RESOURCE}/models"
REQUIRED_SCOPE = "chatgpt.tokens.use.direct"
TERMINAL_REFRESH_ERRORS = {
    "invalid_grant", "invalid_refresh_token", "token_expired",
    "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused",
}

def _official_endpoint(value: str) -> str:
    parsed=urlparse(value)
    if parsed.scheme!="https" or not parsed.hostname or not (parsed.hostname=="openai.com" or parsed.hostname.endswith(".openai.com")):
        raise ChatGPTOAuthError("invalid_discovery", "OpenAI discovery returned a non-OpenAI endpoint", 502)
    return value


class ChatGPTOAuthError(Exception):
    def __init__(self, code: str, message: str, status_code: int = 502):
        super().__init__(message)
        self.code = code
        self.status_code = status_code


def _aware(value: datetime | None) -> datetime | None:
    if value and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def _oauth_error(response: httpx.Response) -> tuple[str, str]:
    try:
        body = response.json()
    except ValueError:
        return "oauth_request_failed", "ChatGPT authorization service returned an invalid response"
    if not isinstance(body, dict):
        return "oauth_request_failed", "ChatGPT authorization service returned an invalid response"
    code = str(body.get("error") or body.get("code") or "oauth_request_failed")[:160]
    description = body.get("error_description") or body.get("detail")
    return code, str(description or "ChatGPT authorization request failed")[:500]


async def validate_id_token(id_token: str, client_id: str, nonce: str | None = None, client: httpx.AsyncClient | None = None) -> dict[str, Any]:
    own_client = client is None
    client = client or httpx.AsyncClient(timeout=15)
    try:
        discovery = await client.get(OIDC_DISCOVERY_ENDPOINT)
        discovery.raise_for_status()
        metadata = discovery.json()
        jwks_response = await client.get(_official_endpoint(metadata["jwks_uri"]))
        jwks_response.raise_for_status()
        header = jwt.get_unverified_header(id_token)
        keys = jwks_response.json().get("keys", [])
        key_data = next((item for item in keys if item.get("kid") == header.get("kid")), None)
        if not key_data:
            raise ChatGPTOAuthError("invalid_id_token", "ChatGPT identity signing key was not found", 401)
        algorithm = header.get("alg")
        supported = metadata.get("id_token_signing_alg_values_supported", ["RS256"])
        if algorithm not in supported or algorithm not in {"RS256", "RS384", "RS512", "ES256", "ES384", "ES512"}:
            raise ChatGPTOAuthError("invalid_id_token", "ChatGPT identity token used an unsupported signing algorithm", 401)
        key = jwt.PyJWK.from_dict(key_data).key
        claims = jwt.decode(
            id_token,
            key,
            algorithms=[algorithm],
            audience=client_id,
            issuer=metadata["issuer"],
            options={"require": ["exp", "iat", "iss", "aud", "sub"]},
        )
        if nonce is not None and claims.get("nonce") != nonce:
            raise ChatGPTOAuthError("invalid_nonce", "ChatGPT sign-in nonce did not match", 401)
        return claims
    except ChatGPTOAuthError:
        raise
    except (httpx.HTTPError, KeyError, ValueError, jwt.PyJWTError) as exc:
        raise ChatGPTOAuthError("invalid_id_token", "ChatGPT identity token could not be verified", 401) from exc
    finally:
        if own_client:
            await client.aclose()


def encrypt(value: str | None) -> str | None:
    return cipher().encrypt(value.encode()).decode() if value else None


def decrypt(value: str | None) -> str | None:
    return cipher().decrypt(value.encode()).decode() if value else None


def subject_hash(subject: str) -> str:
    return hashlib.sha256(subject.encode()).hexdigest()


async def access_token_for(db: Session, connection: ChatGPTConnection, *, client: httpx.AsyncClient | None = None) -> str:
    if connection.status != "connected":
        raise ChatGPTOAuthError("reconnect_required", "Reconnect ChatGPT before using this Agent", 401)
    # F-21: do not raise scope_not_authorized on an empty scopes list here: an
    # empty list is unverified (stored as [] at import), not a verified denial,
    # and raising here would block the refresh below that populates scopes.
    # A non-empty list without REQUIRED_SCOPE is a provider-populated denial
    # and still fails.
    if connection.scopes and REQUIRED_SCOPE not in (connection.scopes or []):
        raise ChatGPTOAuthError("scope_not_authorized", "ChatGPT plan usage was not authorized; reconnect and approve access", 403)
    now = datetime.now(timezone.utc)
    expiry = _aware(connection.expires_at)
    access_token = decrypt(connection.encrypted_access_token)
    scope_authorized = REQUIRED_SCOPE in (connection.scopes or [])
    if scope_authorized and access_token and expiry and expiry > now + timedelta(minutes=2):
        return access_token
    earliest = _aware(connection.earliest_refresh_at)
    if earliest and earliest > now and access_token and expiry and expiry > now:
        if scope_authorized:
            return access_token
        raise ChatGPTOAuthError("scope_not_authorized", "ChatGPT plan usage was not authorized; reconnect and approve access", 403)
    if earliest and earliest > now:
        if not scope_authorized:
            raise ChatGPTOAuthError("scope_not_authorized", "ChatGPT plan usage was not authorized; reconnect and approve access", 403)
        raise ChatGPTOAuthError("refresh_not_yet_allowed", "ChatGPT authorization cannot be refreshed yet; try again shortly", 503)
    refresh_token = decrypt(connection.encrypted_refresh_token)
    if not refresh_token:
        connection.status = "reconnect_required"
        connection.last_error_code = "missing_refresh_token"
        db.commit()
        raise ChatGPTOAuthError("reconnect_required", "Reconnect ChatGPT before using this Agent", 401)
    own_client = client is None
    client = client or httpx.AsyncClient(timeout=20)
    try:
        response = await client.post(TOKEN_ENDPOINT, data={
            "grant_type": "refresh_token",
            "client_id": connection.client_id,
            "refresh_token": refresh_token,
            "resource": API_RESOURCE,
        })
        if response.is_error:
            code, message = _oauth_error(response)
            connection.last_error_code = code
            if code in TERMINAL_REFRESH_ERRORS:
                connection.status = "reconnect_required"
                connection.encrypted_access_token = None
                connection.encrypted_refresh_token = None
                connection.encrypted_id_token = None
                db.commit()
                raise ChatGPTOAuthError(code, "ChatGPT authorization expired; reconnect your account", 401)
            db.commit()
            raise ChatGPTOAuthError(code, message, 503 if response.status_code >= 500 else 502)
        data = response.json()
        new_access = str(data["access_token"])
        new_refresh = str(data.get("refresh_token") or refresh_token)
        refreshed_id_token = str(data["id_token"]) if data.get("id_token") else None
        if refreshed_id_token:
            claims = await validate_id_token(refreshed_id_token, connection.client_id, client=client)
            if str(claims.get("sub")) != decrypt(connection.encrypted_identity_subject):
                connection.status = "reconnect_required"
                connection.last_error_code = "identity_changed"
                connection.encrypted_access_token = None
                connection.encrypted_refresh_token = None
                connection.encrypted_id_token = None
                db.commit()
                raise ChatGPTOAuthError("identity_changed", "ChatGPT account identity changed; reconnect your account", 401)
        connection.encrypted_access_token = encrypt(new_access)
        connection.encrypted_refresh_token = encrypt(new_refresh)
        if refreshed_id_token:
            connection.encrypted_id_token = encrypt(refreshed_id_token)
        connection.expires_at = now + timedelta(seconds=int(data.get("expires_in", 3600)))
        earliest_value = data.get("earliest_refresh_at")
        if isinstance(earliest_value, (int, float)):
            connection.earliest_refresh_at = datetime.fromtimestamp(earliest_value, timezone.utc)
        elif isinstance(earliest_value, str):
            connection.earliest_refresh_at = datetime.fromisoformat(earliest_value.replace("Z", "+00:00"))
        if data.get("scope"):
            connection.scopes = str(data["scope"]).split()
        connection.status = "connected"
        connection.last_error_code = None
        db.commit()
        if REQUIRED_SCOPE not in (connection.scopes or []):
            raise ChatGPTOAuthError("scope_not_authorized", "ChatGPT plan usage is no longer authorized; reconnect and approve access", 403)
        return new_access
    except ChatGPTOAuthError:
        raise
    except (httpx.HTTPError, KeyError, ValueError) as exc:
        db.rollback()
        raise ChatGPTOAuthError("refresh_unavailable", "ChatGPT authorization is temporarily unavailable", 503) from exc
    finally:
        if own_client:
            await client.aclose()


async def discover_models(access_token: str, *, client: httpx.AsyncClient | None = None) -> list[dict[str, str]]:
    own_client = client is None
    client = client or httpx.AsyncClient(timeout=20)
    try:
        response = await client.get(MODELS_ENDPOINT, headers={"Authorization": f"Bearer {access_token}"})
        if response.is_error:
            code, message = _oauth_error(response)
            raise ChatGPTOAuthError(code, message, response.status_code)
        body = response.json()
        if not isinstance(body, dict):
            raise ValueError("invalid models response")
        rows = body.get("models") or body.get("data") or []
        visible = [row for row in rows if isinstance(row, dict) and row.get("visibility", "list") == "list"]
        return [{"id": str(row.get("slug") or row.get("id")), "name": str(row.get("display_name") or row.get("slug") or row.get("id"))} for row in visible if row.get("slug") or row.get("id")]
    except ChatGPTOAuthError:
        raise
    except (httpx.HTTPError, ValueError) as exc:
        raise ChatGPTOAuthError("models_unavailable", "ChatGPT models are temporarily unavailable", 503) from exc
    finally:
        if own_client:
            await client.aclose()


async def revoke_connection(connection: ChatGPTConnection, *, client: httpx.AsyncClient | None = None) -> None:
    refresh_token = decrypt(connection.encrypted_refresh_token)
    if not refresh_token:
        return
    own_client = client is None
    client = client or httpx.AsyncClient(timeout=15)
    try:
        discovery = await client.get(OIDC_DISCOVERY_ENDPOINT)
        discovery.raise_for_status()
        endpoint = _official_endpoint(discovery.json()["revocation_endpoint"])
        response = await client.post(endpoint, data={"token": refresh_token, "token_type_hint": "refresh_token", "client_id": connection.client_id})
        if response.status_code != 200:
            code, message = _oauth_error(response)
            raise ChatGPTOAuthError(code, message, 502)
    except ChatGPTOAuthError:
        raise
    except (httpx.HTTPError, KeyError, ValueError) as exc:
        raise ChatGPTOAuthError("revocation_unavailable", "Could not disconnect ChatGPT safely; try again", 503) from exc
    finally:
        if own_client:
            await client.aclose()
