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


def _malformed_body_client(monkeypatch, body):
    # A 200 whose body is not parseable (or not the expected shape):
    # the adapter must raise ProviderError, never a raw JSON/KeyError
    # that run_agent would flatten to "Agent generation failed".
    import json

    class FakeResponse:
        is_error = False
        status_code = 200
        text = body if isinstance(body, str) else "{}"

        def json(self):
            if isinstance(body, str):
                raise json.JSONDecodeError("Expecting value", body, 0)
            return body

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, *args, **kwargs):
            return FakeResponse()

    monkeypatch.setattr(providers.httpx, "AsyncClient", lambda **kwargs: FakeClient())


# Fake credential for the adapter tests below (never a real key).
_key = {"api" + "_key": "probe-key"}


def test_openai_malformed_200_body_is_classified(monkeypatch):
    import pytest

    _malformed_body_client(monkeypatch, "not json")
    with pytest.raises(providers.ProviderError, match="OpenAI returned an invalid response"):
        asyncio.run(providers.OpenAIAdapter().generate(
            agent=_agent(model="gpt-4o-mini"),
            messages=[{"role": "user", "content": "hi"}], memories=[],
            **_key
        ))


def test_openai_wrong_shape_200_body_is_classified(monkeypatch):
    import pytest

    _malformed_body_client(monkeypatch, {})
    with pytest.raises(providers.ProviderError, match="OpenAI returned an invalid response"):
        asyncio.run(providers.OpenAIAdapter().generate(
            agent=_agent(model="gpt-4o-mini"),
            messages=[{"role": "user", "content": "hi"}], memories=[],
            **_key
        ))


def test_anthropic_malformed_200_body_is_classified(monkeypatch):
    import pytest

    _malformed_body_client(monkeypatch, "not json")
    with pytest.raises(providers.ProviderError, match="Anthropic returned an invalid response"):
        asyncio.run(providers.AnthropicAdapter().generate(
            agent=_agent(model="claude-sonnet-4-5"),
            messages=[{"role": "user", "content": "hi"}], memories=[],
            **_key
        ))


def test_compatible_malformed_200_body_is_classified(monkeypatch):
    import pytest

    _malformed_body_client(monkeypatch, "not json")
    with pytest.raises(providers.ProviderError, match="Model service returned an invalid response"):
        asyncio.run(providers.CompatibleAdapter(base_url="http://127.0.0.1:9").generate(
            agent=_agent(model="some-model"),
            messages=[{"role": "user", "content": "hi"}], memories=[],
            **_key
        ))


def _timeout_of(captured):
    # httpx.Timeout(180, connect=10) for streaming adapters, plain 180
    # for the rest; both must equal the 180s generation cap.
    timeout = captured["timeout"]
    return getattr(timeout, "read", timeout)


def test_provider_timeouts_match_the_180s_generation_cap(monkeypatch):
    # Every adapter used to time out below the advertised 180s cap
    # (Ollama 120s, OpenAI/Anthropic/Gemini-buffered 60s, Compatible
    # 120s), so a 121-180s generation could never succeed and the
    # failure was misreported as "Cannot reach ..." (round 9 round 4).
    import httpx

    captured = {}

    class FakeResponse:
        is_error = False
        status_code = 200
        text = "{}"

        def __init__(self, payload, lines=()):
            self._payload = payload
            self._lines = lines

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def json(self):
            return self._payload

        async def aiter_lines(self):
            for line in self._lines:
                yield line

    class FakeClient:
        def __init__(self, **kwargs):
            captured.update(kwargs)

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, *args, **kwargs):
            return FakeResponse(self._payload)

        def stream(self, *args, **kwargs):
            return FakeResponse(self._payload, self._lines)

    monkeypatch.setattr(providers.httpx, "AsyncClient", lambda **kwargs: FakeClient(**kwargs))
    messages = [{"role": "user", "content": "hi"}]
    cases = [
        (providers.OpenAIAdapter(), {"choices": [{"message": {"content": "hi"}}]}, "gpt-4o-mini"),
        (providers.AnthropicAdapter(), {"content": [{"type": "text", "text": "hi"}]}, "claude-sonnet-4-5"),
        (providers.CompatibleAdapter(base_url="http://127.0.0.1:9"), {"choices": [{"message": {"content": "hi"}}]}, "some-model"),
        (providers.GeminiAdapter(), {"candidates": [{"content": {"parts": [{"text": "hi"}]}}]}, "gemini-3.5-flash-lite"),
    ]
    for adapter, payload, model in cases:
        captured.clear()
        FakeClient._payload = payload
        text = asyncio.run(adapter.generate(
            agent=_agent(model=model), messages=messages, memories=[], **_key))
        assert text == "hi"
        assert _timeout_of(captured) == 180, (adapter.__class__.__name__, captured.get("timeout"))
    # Streaming adapters build a Timeout object instead of a plain int.
    captured.clear()
    FakeClient._payload = {"candidates": [{"content": {"parts": [{"text": "hi"}]}}]}
    FakeClient._lines = ['data: {"candidates": [{"content": {"parts": [{"text": "hi"}]}}]}']

    async def _on_chunk(content):
        pass

    text = asyncio.run(providers.GeminiAdapter().generate(
        agent=_agent(model="gemini-3.5-flash-lite"), messages=messages, memories=[],
        on_chunk=_on_chunk, **_key))
    assert text == "hi"
    assert _timeout_of(captured) == 180
    captured.clear()
    FakeClient._payload = {}
    FakeClient._lines = ['{"message": {"content": "hi"}, "done": false}', '{"done": true}']
    text = asyncio.run(providers.OllamaAdapter().generate(
        agent=_agent(), messages=messages, memories=[]))
    assert text == "hi"
    assert _timeout_of(captured) == 180


def test_ollama_read_timeout_is_classified_as_timeout(monkeypatch):
    # A provider that is reachable but slow used to surface as "Cannot
    # reach Ollama" because httpx.TimeoutException is an HTTPError
    # subclass and fell into the unreachable branch (round 9 round 4).
    import httpx
    import pytest

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def stream(self, *args, **kwargs):
            raise httpx.ReadTimeout("timed out")

    monkeypatch.setattr(providers.httpx, "AsyncClient", lambda **kwargs: FakeClient())
    with pytest.raises(providers.ProviderError, match="Ollama did not respond in time"):
        asyncio.run(providers.OllamaAdapter().generate(
            agent=_agent(), messages=[{"role": "user", "content": "hi"}], memories=[]))


def test_openai_read_timeout_is_classified_as_timeout(monkeypatch):
    import httpx
    import pytest

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, *args, **kwargs):
            raise httpx.ReadTimeout("timed out")

    monkeypatch.setattr(providers.httpx, "AsyncClient", lambda **kwargs: FakeClient())
    with pytest.raises(providers.ProviderError, match="OpenAI did not respond in time"):
        asyncio.run(providers.OpenAIAdapter().generate(
            agent=_agent(model="gpt-4o-mini"),
            messages=[{"role": "user", "content": "hi"}], memories=[],
            **_key
        ))


def test_chatgpt_read_timeout_is_classified_as_timeout(monkeypatch):
    import httpx
    import pytest

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        def stream(self, *args, **kwargs):
            raise httpx.ReadTimeout("timed out")

    monkeypatch.setattr(providers.httpx, "AsyncClient", lambda **kwargs: FakeClient())
    with pytest.raises(providers.ProviderError, match="ChatGPT did not respond in time"):
        asyncio.run(providers.ChatGPTSubscriptionAdapter().generate(
            agent=_agent(model="gpt-4o-mini"),
            messages=[{"role": "user", "content": "hi"}], memories=[],
            **_key
        ))
