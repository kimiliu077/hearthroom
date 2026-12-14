# Audit batch A (2026-12-13): share-link permission, login timing
# side channel, test-environment login rate limit.
import hearthroom.main as main_module
from .conftest import reg, auth
from .test_api import setup_group


def test_member_cannot_share_another_members_message(client):
    a, b, g = setup_group(client)  # a is room owner, b is member
    m_owner = client.post(f"/groups/{g['id']}/messages", headers=auth(a),
                          json={"content": "Owner note"}).json()
    m_member = client.post(f"/groups/{g['id']}/messages", headers=auth(b),
                           json={"content": "Member note"}).json()
    # Member sharing the owner's message: forbidden.
    r = client.post(f"/groups/{g['id']}/messages/{m_owner['id']}/share",
                    headers=auth(b), json={"expires_hours": 72})
    assert r.status_code == 403, r.text
    # Sender sharing own message: allowed.
    r = client.post(f"/groups/{g['id']}/messages/{m_member['id']}/share",
                    headers=auth(b), json={"expires_hours": 72})
    assert r.status_code == 200, r.text
    # Room owner sharing a member's message: allowed.
    r = client.post(f"/groups/{g['id']}/messages/{m_member['id']}/share",
                    headers=auth(a), json={"expires_hours": 72})
    assert r.status_code == 200, r.text


def test_login_unknown_email_and_wrong_password_look_identical(client, monkeypatch):
    reg(client, "known@example.com", "Known")
    calls = []
    real_verify = main_module.verify_password
    monkeypatch.setattr(main_module, "verify_password",
                        lambda pw, h: calls.append(h) or real_verify(pw, h))
    r_unknown = client.post("/auth/login", json={
        "email": "ghost@example.com", "password": "safe-password-123"})
    # A password verification must run even when the account does not
    # exist, otherwise response timing enumerates registered emails.
    assert len(calls) == 1
    r_wrong = client.post("/auth/login", json={
        "email": "known@example.com", "password": "wrong-password-123"})
    assert len(calls) == 2
    assert r_unknown.status_code == r_wrong.status_code == 401
    assert r_unknown.json() == r_wrong.json()


def test_login_rate_limit_is_generous_in_test_environment(client):
    reg(client, "burst@example.com", "Burst")
    # conftest sets ENVIRONMENT=test. The production login cap is
    # 10/minute/IP; the E2E suite logs in far more often than that from
    # one IP and tripped 429s (CI a-e shard, 2026-12-13). In test the
    # cap must not fire at production levels.
    for _ in range(15):
        r = client.post("/auth/login", json={
            "email": "burst@example.com", "password": "safe-password-123"})
        assert r.status_code == 200, r.text
