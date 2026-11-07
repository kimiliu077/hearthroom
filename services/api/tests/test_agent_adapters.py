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


def _agent(**overrides):
    fields = dict(
        name="Nomi",
        model="qwen3:1.7b",
        role_description="A helpful family assistant",
        system_instructions="Be concise.",
        temperature=0.4,
        max_output_tokens=128,
    )
    fields.update(overrides)
    return SimpleNamespace(**fields)


def test_ollama_invalid_url_is_classified_not_flattened(monkeypatch):
    # httpx.InvalidURL is NOT an httpx.HTTPError subclass, so a bare
    # `except httpx.HTTPError` missed it and run_agent flattened it to
    # the generic "Agent generation failed". It must surface as the
    # Ollama-unreachable message instead (e.g. a NO_PROXY value with a
    # bracketed IPv6 entry makes AsyncClient construction raise it).
    import httpx
    import pytest

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def stream(self, *args, **kwargs):
            raise httpx.InvalidURL("Invalid port: ':1]'")

    monkeypatch.setattr(providers.httpx, "AsyncClient", lambda **kwargs: FakeClient())
    with pytest.raises(providers.ProviderError, match="Cannot reach Ollama"):
        asyncio.run(providers.OllamaAdapter().generate(
            agent=_agent(), messages=[{"role": "user", "content": "hi"}], memories=[],
        ))


def test_ollama_status_error_carries_provider_detail(monkeypatch):
    # A 404 for a missing model used to read "Ollama request failed
    # (404)"; the provider's own "model 'x' not found" was discarded.
    import pytest

    class FakeResponse:
        is_error = True
        status_code = 404

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def aread(self):
            return b'{"error": "model \'qwen3:99b-nonexistent\' not found"}'

        async def aiter_lines(self):
            if False:
                yield ""

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def stream(self, *args, **kwargs):
            return FakeResponse()

    monkeypatch.setattr(providers.httpx, "AsyncClient", lambda **kwargs: FakeClient())
    with pytest.raises(providers.ProviderError) as excinfo:
        asyncio.run(providers.OllamaAdapter().generate(
            agent=_agent(model="qwen3:99b-nonexistent"),
            messages=[{"role": "user", "content": "hi"}], memories=[],
        ))
    assert str(excinfo.value) == (
        "Ollama request failed (404): model 'qwen3:99b-nonexistent' not found"
    )


def test_gemini_stream_bad_key_carries_provider_detail(monkeypatch):
    # Google's error body says "API key not valid. ..."; the stream
    # branch read it with aread() and threw it away, leaving only (400).
    import pytest

    class FakeResponse:
        is_error = True
        status_code = 400

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def aread(self):
            return b'{"error": {"code": 400, "message": "API key not valid. Please pass a valid API key.", "status": "INVALID_ARGUMENT"}}'

        async def aiter_lines(self):
            if False:
                yield ""

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def stream(self, *args, **kwargs):
            return FakeResponse()

    monkeypatch.setattr(providers.httpx, "AsyncClient", lambda **kwargs: FakeClient())
    chunks = []

    async def on_chunk(content):
        chunks.append(content)

    with pytest.raises(providers.ProviderError) as excinfo:
        asyncio.run(providers.GeminiAdapter().generate(
            agent=_agent(model="gemini-3.5-flash-lite"),
            messages=[{"role": "user", "content": "hi"}], memories=[],
            api_key="AIzaSyFakeKeyForProbe", on_chunk=on_chunk,
        ))
    assert str(excinfo.value) == (
        "Gemini request failed (400): API key not valid. Please pass a valid API key."
    )


def test_gemini_buffered_invalid_url_is_classified(monkeypatch):
    import httpx
    import pytest

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, *args, **kwargs):
            raise httpx.InvalidURL("Invalid port: ':1]'")

    monkeypatch.setattr(providers.httpx, "AsyncClient", lambda **kwargs: FakeClient())
    with pytest.raises(providers.ProviderError, match="Cannot reach the Gemini model service"):
        asyncio.run(providers.GeminiAdapter().generate(
            agent=_agent(model="gemini-3.5-flash-lite"),
            messages=[{"role": "user", "content": "hi"}], memories=[],
            api_key="AIzaSyFakeKeyForProbe",
        ))


def test_openai_transport_failure_is_classified(monkeypatch):
    # OpenAI/Anthropic had no try/except around the POST at all, so any
    # transport failure escaped as a raw exception and was flattened to
    # "Agent generation failed" by run_agent.
    import httpx
    import pytest

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, *args, **kwargs):
            raise httpx.ConnectError("connection refused")

    monkeypatch.setattr(providers.httpx, "AsyncClient", lambda **kwargs: FakeClient())
    with pytest.raises(providers.ProviderError, match="Cannot reach the OpenAI model service"):
        asyncio.run(providers.OpenAIAdapter().generate(
            agent=_agent(model="gpt-4o-mini"),
            messages=[{"role": "user", "content": "hi"}], memories=[],
            api_key="sk-fake",
        ))


def test_provider_detail_ignores_unparseable_body():
    assert providers._provider_detail(b"not json") == ""
    assert providers._provider_detail(b'{"error": {"code": 400}}') == ""
    assert providers._provider_detail(b'{"error": "boom"}') == "boom"
    assert providers._request_failed("Gemini", 400, b"{}") == "Gemini request failed (400)"
    assert providers._request_failed("Gemini", 400, None) == "Gemini request failed (400)"
