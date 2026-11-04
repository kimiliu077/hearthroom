import time

import pytest

import commonroom.main as main_module
from .conftest import reg, auth
from .test_api import setup_group


def test_consecutive_mentions_each_get_a_reply(client, monkeypatch):
    """Mentions of an agent already running used to be silently dropped,
    so consecutive @agent messages only ever got a reply to the first.
    They are now queued and run in order when the current run finishes.
    The generation is slowed with a patched bounded_generate so the
    second mention genuinely arrives while the first run is in flight;
    no external provider is needed (mock agent)."""
    calls = {"n": 0}

    async def slow_generate(adapter, **kwargs):
        calls["n"] += 1
        import asyncio
        await asyncio.sleep(1.5)
        return f"queued reply {calls['n']}"

    monkeypatch.setattr(main_module, "bounded_generate", slow_generate)
    a, b, g = setup_group(client)
    agent = client.post("/agents", headers=auth(a), json={"name": "Slow", "provider": "mock"}).json()
    assert client.post(f"/groups/{g['id']}/agents", headers=auth(a), json={"agent_id": agent["id"]}).status_code == 200
    assert client.post(f"/groups/{g['id']}/messages", headers=auth(a), json={"content": "@Slow one"}).status_code == 201
    assert client.post(f"/groups/{g['id']}/messages", headers=auth(a), json={"content": "@Slow two"}).status_code == 201
    deadline = time.time() + 15
    agent_messages = []
    while time.time() < deadline:
        messages = client.get(f"/groups/{g['id']}/messages", headers=auth(a)).json()
        agent_messages = [m for m in messages if m["sender_type"] == "agent"]
        if len(agent_messages) >= 2:
            break
        time.sleep(0.2)
    assert [m["content"] for m in agent_messages] == ["queued reply 1", "queued reply 2"]


def test_stop_clears_queued_mentions(client, monkeypatch):
    """Pressing Stop must clear the queue: a stopped agent does not keep
    replying to mentions that arrived while it was running."""
    async def slow_generate(adapter, **kwargs):
        import asyncio
        await asyncio.sleep(5)
        return "should never land"

    monkeypatch.setattr(main_module, "bounded_generate", slow_generate)
    a, b, g = setup_group(client)
    agent = client.post("/agents", headers=auth(a), json={"name": "Slow", "provider": "mock"}).json()
    assert client.post(f"/groups/{g['id']}/agents", headers=auth(a), json={"agent_id": agent["id"]}).status_code == 200
    assert client.post(f"/groups/{g['id']}/messages", headers=auth(a), json={"content": "@Slow one"}).status_code == 201
    assert client.post(f"/groups/{g['id']}/messages", headers=auth(a), json={"content": "@Slow two"}).status_code == 201
    # Cancel the running generation while it is still sleeping; the
    # queued mention must be dropped with it.
    assert client.delete(f"/groups/{g['id']}/generations/{agent['id']}", headers=auth(a)).status_code == 200
    deadline = time.time() + 5
    while time.time() < deadline and main_module.pending_mentions.get(f"{g['id']}:{agent['id']}"):
        time.sleep(0.2)
    assert main_module.pending_mentions.get(f"{g['id']}:{agent['id']}", []) == []
    time.sleep(0.5)
    messages = client.get(f"/groups/{g['id']}/messages", headers=auth(a)).json()
    assert sum(m["sender_type"] == "agent" for m in messages) == 0
