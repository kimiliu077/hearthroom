import asyncio
from types import SimpleNamespace

from packages.agent_adapters import providers


def test_ollama_streams_chunks_and_keeps_model_warm(monkeypatch):
    captured = {}

    class FakeResponse:
        is_error = False
        status_code = 200

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def aiter_lines(self):
            yield '{"message":{"content":"Hello"},"done":false}'
            yield '{"message":{"content":" there"},"done":false}'
            yield '{"done":true}'

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def stream(self, method, url, json):
            captured.update(method=method, url=url, payload=json)
            return FakeResponse()

    monkeypatch.setattr(providers.httpx, "AsyncClient", lambda **kwargs: FakeClient())
    agent = SimpleNamespace(
        name="Nomi",
        model="qwen3:1.7b",
        role_description="A helpful family assistant",
        system_instructions="Be concise.",
        temperature=0.4,
        max_output_tokens=128,
    )
    chunks = []

    async def on_chunk(content):
        chunks.append(content)

    text = asyncio.run(providers.OllamaAdapter().generate(
        agent=agent,
        messages=[{"role": "user", "content": "@Nomi hello"}],
        memories=[],
        on_chunk=on_chunk,
    ))

    assert text == "Hello there"
    assert chunks == ["Hello", "Hello there"]
    assert captured["method"] == "POST"
    assert captured["payload"]["keep_alive"] == "30m"
    assert captured["payload"]["stream"] is True
