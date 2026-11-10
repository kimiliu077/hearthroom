import json
import logging
import re
import time
import httpx
gen_log = logging.getLogger("commonroom.generation")
if not gen_log.handlers:
    _h = logging.StreamHandler()
    _h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    gen_log.addHandler(_h)
gen_log.setLevel(logging.INFO)
gen_log.propagate = False
class ProviderError(Exception): pass
def _provider_detail(raw):
    # Short human-readable detail from a provider error body, e.g.
    # "API key not valid. Please pass a valid API key." or
    # "model 'qwen3:99b-nonexistent' not found". Only the parsed message
    # field is used (never the raw body, so no request data or credentials
    # can leak into the run card), truncated to one line.
    try:
        body = json.loads(raw[:8192]) if isinstance(raw, (bytes, str)) else {}
    except (json.JSONDecodeError, UnicodeDecodeError, ValueError):
        return ""
    if not isinstance(body, dict):
        return ""
    err = body.get("error")
    if isinstance(err, dict):
        msg = err.get("message") or err.get("msg") or ""
    elif isinstance(err, str):
        msg = err
    else:
        msg = body.get("message") or ""
    if not isinstance(msg, str):
        return ""
    return " ".join(msg.split())[:160]
def _request_failed(provider, status, raw=None):
    # "Gemini request failed (400): API key not valid. ..." — the status
    # alone does not tell the user what to fix; the provider's own
    # message does. Falls back to the bare status form when the body
    # carries no parseable message.
    detail = _provider_detail(raw) if raw is not None else ""
    base = f"{provider} request failed ({status})"
    return f"{base}: {detail}" if detail else base
class MockAdapter:
    async def generate(self,*,agent,messages,memories,api_key=None,max_output_tokens=None):
        last=messages[-1]["content"] if messages else ""
        return f"{agent.name}: I received your request: {last[:240]}" + (f" I can use {len(memories)} authorized memory item(s)." if memories else "")
class OpenAIAdapter:
    async def generate(self,*,agent,messages,memories,api_key=None,max_output_tokens=None):
        if not api_key: raise ProviderError("OpenAI API key is not configured")
        context="\n".join(f"- {m.content}" for m in memories)
        payload={"model":agent.model,"messages":[{"role":"system","content":agent.system_instructions+"\nAuthorized group memory:\n"+context}]+messages,"max_tokens":max_output_tokens or agent.max_output_tokens,"temperature":agent.temperature}
        async with httpx.AsyncClient(timeout=180) as c:
            try:
                r=await c.post("https://api.openai.com/v1/chat/completions",headers={"Authorization":f"Bearer {api_key}"},json=payload)
            except httpx.TimeoutException as exc: raise ProviderError("OpenAI did not respond in time") from exc
            except (httpx.HTTPError, httpx.InvalidURL) as exc: raise ProviderError("Cannot reach the OpenAI model service") from exc
        if r.is_error: raise ProviderError(_request_failed("OpenAI", r.status_code, r.text))
        # A 200 with a malformed body used to escape as a raw JSON/KeyError
        # and get flattened to "Agent generation failed" by run_agent
        # (round 9 round 3); classify it like the other adapters do.
        try:
            return r.json()["choices"][0]["message"]["content"]
        except (ValueError, AttributeError, TypeError, KeyError) as exc:
            raise ProviderError("OpenAI returned an invalid response") from exc
class ChatGPTSubscriptionAdapter:
    ERROR_MESSAGES={
        "subscription_sharing_user_not_eligible":"This ChatGPT account is not eligible for subscription model access.",
        "subscription_sharing_usage_limit_exceeded":"Your ChatGPT plan usage limit has been reached. Check ChatGPT Settings → Usage.",
        "subscription_sharing_usage_unavailable":"ChatGPT plan usage is temporarily unavailable.",
        "subscription_sharing_unsupported_capability":"This request uses a capability that ChatGPT Subscription does not support.",
        "subscription_sharing_route_not_supported":"This model route is not available for ChatGPT Subscription.",
        "subscription_sharing_invalid_user":"Reconnect your ChatGPT account.",
        "chatpass_v2_scope_not_authorized":"Reconnect ChatGPT and approve plan usage.",
        "subscription_sharing_user_unavailable":"ChatGPT plan usage is temporarily unavailable.",
    }
    async def generate(self,*,agent,messages,memories,api_key=None,max_output_tokens=None,on_chunk=None):
        if not api_key: raise ProviderError("Connect ChatGPT before using this Agent")
        context="\n".join(f"- {m.content}" for m in memories)
        instructions=agent.system_instructions[:12000]
        if context: instructions += "\nAuthorized group memory:\n"+context
        instructions= instructions[:28000] + f"\nKeep the response concise and under approximately {max_output_tokens or agent.max_output_tokens} tokens."
        input_items=[]
        remaining_chars=48000
        selected=[]
        for message in reversed(messages[-20:]):
            content=str(message.get("content", ""))
            if remaining_chars<=0: break
            selected.append((message,content[-remaining_chars:])); remaining_chars-=len(content)
        for message,content in reversed(selected):
            role=message.get("role")
            if role not in {"user","assistant"}: role="user"
            input_items.append({"role":role,"content":content})
        payload={"model":agent.model,"instructions":instructions,"input":input_items,"stream":True,"store":False}
        parts=[]; completed=False
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(180,connect=15)) as c:
                async with c.stream("POST","https://api.openai.com/v1/responses",headers={"Authorization":f"Bearer {api_key}","Accept":"text/event-stream"},json=payload) as r:
                    if r.is_error:
                        raw=await r.aread()
                        try: body=json.loads(raw)
                        except (json.JSONDecodeError,UnicodeDecodeError): body={}
                        error=body.get("error") if isinstance(body,dict) and isinstance(body.get("error"),dict) else body
                        code=str(error.get("code") or error.get("type") or "request_failed") if isinstance(error,dict) else "request_failed"
                        raise ProviderError(self.ERROR_MESSAGES.get(code,f"ChatGPT Subscription request failed ({r.status_code})"))
                    async for line in r.aiter_lines():
                        if not line.startswith("data:"): continue
                        data=line[5:].strip()
                        if not data or data=="[DONE]": continue
                        try: event=json.loads(data)
                        except json.JSONDecodeError: raise ProviderError("ChatGPT returned invalid streaming data")
                        event_type=event.get("type")
                        if event_type=="response.output_text.delta":
                            delta=event.get("delta","")
                            if delta:
                                parts.append(delta)
                                if on_chunk: await on_chunk("".join(parts))
                        elif event_type=="response.completed": completed=True
                        elif event_type in {"response.failed","response.incomplete","response.interrupted"}:
                            error=(event.get("response") or {}).get("error") or event.get("error") or {}
                            code=str(error.get("code") or event_type)
                            raise ProviderError(self.ERROR_MESSAGES.get(code,"ChatGPT did not complete the response"))
        except ProviderError: raise
        except httpx.TimeoutException as exc: raise ProviderError("ChatGPT did not respond in time") from exc
        except (httpx.HTTPError, httpx.InvalidURL) as exc: raise ProviderError("Cannot reach the ChatGPT model service") from exc
        if not completed: raise ProviderError("ChatGPT stream ended before response.completed")
        text="".join(parts).strip()
        if not text: raise ProviderError("ChatGPT returned an empty response")
        return text
class GeminiAdapter:
    async def generate(self,*,agent,messages,memories,api_key=None,max_output_tokens=None,on_chunk=None):
        if not api_key: raise ProviderError("Gemini API key is not configured")
        if not messages: raise ProviderError("No messages to respond to")
        # The model name goes into the URL path, so it must not carry
        # slashes or other path characters supplied by an agent owner.
        if not re.fullmatch(r"[A-Za-z0-9._-]+", agent.model or ""): raise ProviderError("Invalid Gemini model")
        context="\n".join(f"- {m.content}" for m in memories)
        identity=f"You are {agent.name}, a participant in a group conversation."
        role=getattr(agent, "role_description", "") or ""
        if role: identity+=f" Your role is: {role}."
        system_text=identity+"\n"+agent.system_instructions
        if context: system_text+="\nAuthorized group memory:\n"+context
        # Keep the conversation history, not just the last message:
        # run_agent passes up to 20 recent messages, and the old code
        # dropped all but the last one, so follow-ups that referred to
        # earlier turns ("它是什么颜色？") could not be answered.
        # Gemini needs alternating user/model roles starting with user.
        contents=[]
        for message in messages[-20:]:
            role_in=message.get("role", "user")
            role_out="model" if role_in == "assistant" else "user"
            text=str(message.get("content", ""))
            if role_out == "assistant" or role_out == "model":
                text="[Previous message from a different AI participant; do not imitate its name or response template.]\n"+text
            if contents and contents[-1]["role"] == role_out:
                contents[-1]["parts"][0]["text"]+="\n"+text
            else:
                contents.append({"role": role_out, "parts": [{"text": text}]})
        while contents and contents[0]["role"] != "user":
            contents.pop(0)
        if not contents: raise ProviderError("No messages to respond to")
        if contents[-1]["role"] == "user" and getattr(agent, "name", ""):
            contents[-1]["parts"][0]["text"]=re.sub(rf"@{re.escape(agent.name)}\b", "", contents[-1]["parts"][0]["text"], flags=re.IGNORECASE).strip()
        url=f"https://generativelanguage.googleapis.com/v1beta/models/{agent.model}:generateContent"
        payload={"systemInstruction": {"parts": [{"text": system_text}]}, "contents": contents, "generationConfig": {"maxOutputTokens": max_output_tokens or agent.max_output_tokens, "temperature": agent.temperature}}
        if on_chunk is not None:
            # Streamed mentions: without streaming the UI shows only
            # "Thinking" until the whole reply arrives, which made Gemini
            # look slower than streaming providers even when it was not.
            # streamGenerateContent emits SSE data lines; accumulate and
            # publish each partial reply the same way Ollama does.
            stream_url=url.replace(":generateContent", ":streamGenerateContent")
            _st0 = time.monotonic()
            gen_log.info("gemini stream start model=%s", agent.model)
            try:
                async with httpx.AsyncClient(timeout=httpx.Timeout(180, connect=10)) as c:
                    async with c.stream("POST", stream_url, params={"key": api_key, "alt": "sse"}, json=payload) as r:
                        if r.is_error:
                            raw=await r.aread()
                            gen_log.warning("gemini stream http error status=%s elapsed=%.1fs", r.status_code, time.monotonic() - _st0)
                            raise ProviderError(_request_failed("Gemini", r.status_code, raw))
                        parts_text=[]
                        async for line in r.aiter_lines():
                            if not line.startswith("data:"): continue
                            chunk_text=line[5:].strip()
                            if not chunk_text: continue
                            try: data=json.loads(chunk_text)
                            except ValueError as exc: raise ProviderError("Gemini returned an invalid response") from exc
                            try:
                                pieces=(data.get("candidates") or [{}])[0].get("content", {}).get("parts") or []
                                delta="".join(part.get("text", "") for part in pieces)
                            except (AttributeError, TypeError) as exc: raise ProviderError("Gemini returned an invalid response") from exc
                            if delta:
                                if not parts_text:
                                    gen_log.info("gemini first chunk elapsed=%.1fs", time.monotonic() - _st0)
                                parts_text.append(delta)
                                await on_chunk("".join(parts_text))
            except ProviderError: raise
            except httpx.TimeoutException as exc: raise ProviderError("Gemini did not respond in time") from exc
            except (httpx.HTTPError, httpx.InvalidURL) as exc: raise ProviderError("Cannot reach the Gemini model service") from exc
            gen_log.info("gemini stream end chunks=%d total_len=%d elapsed=%.1fs", len(parts_text), sum(len(x) for x in parts_text), time.monotonic() - _st0)
            text="".join(parts_text).strip()
            if not text: raise ProviderError("Gemini returned an empty response")
            return text
        try:
            async with httpx.AsyncClient(timeout=180) as c: r=await c.post(url,params={"key":api_key},json=payload)
        except httpx.TimeoutException as exc: raise ProviderError("Gemini did not respond in time") from exc
        except (httpx.HTTPError, httpx.InvalidURL) as exc: raise ProviderError("Cannot reach the Gemini model service") from exc
        if r.is_error:
            gen_log.warning("gemini buffered http error status=%s", r.status_code)
            raise ProviderError(_request_failed("Gemini", r.status_code, r.text))
        try:
            data=r.json()
            parts=(data.get("candidates") or [{}])[0].get("content", {}).get("parts") or []
            text="".join(part.get("text", "") for part in parts).strip()
            gen_log.info("gemini buffered done text_len=%d", len(text))
        except (ValueError, AttributeError, TypeError) as exc: raise ProviderError("Gemini returned an invalid response") from exc
        if not text: raise ProviderError("Gemini returned an empty response")
        return text
class AnthropicAdapter:
    async def generate(self,*,agent,messages,memories,api_key=None,max_output_tokens=None):
        if not api_key: raise ProviderError("Anthropic API key is not configured")
        context="\n".join(f"- {m.content}" for m in memories)
        payload={"model":agent.model,"system":agent.system_instructions+"\nAuthorized group memory:\n"+context,"messages":messages,"max_tokens":max_output_tokens or agent.max_output_tokens,"temperature":agent.temperature}
        async with httpx.AsyncClient(timeout=180) as c:
            try:
                r=await c.post("https://api.anthropic.com/v1/messages",headers={"x-api-key":api_key,"anthropic-version":"2023-06-01"},json=payload)
            except httpx.TimeoutException as exc: raise ProviderError("Anthropic did not respond in time") from exc
            except (httpx.HTTPError, httpx.InvalidURL) as exc: raise ProviderError("Cannot reach the Anthropic model service") from exc
        if r.is_error: raise ProviderError(_request_failed("Anthropic", r.status_code, r.text))
        try:
            return "".join(part.get("text","") for part in r.json().get("content",[]) if part.get("type")=="text")
        except (ValueError, AttributeError, TypeError) as exc:
            raise ProviderError("Anthropic returned an invalid response") from exc
class OllamaAdapter:
    def __init__(self,base_url="http://127.0.0.1:11434"): self.base_url=base_url
    async def generate(self,*,agent,messages,memories,api_key=None,max_output_tokens=None,on_chunk=None):
        base=self.base_url.rstrip("/")
        context="\n".join(f"- {m.content}" for m in memories)
        history=[]
        for message in messages[-10:]:
            item=dict(message)
            if item["role"]=="assistant": item["content"]="[Previous message from a different AI participant; do not imitate its name or response template.]\n"+item["content"]
            history.append(item)
        if history and history[-1]["role"]=="user": history[-1]["content"]=re.sub(rf"@{re.escape(agent.name)}\b", "", history[-1]["content"], flags=re.IGNORECASE).strip()
        identity=f"You are {agent.name}, a participant in a group conversation. Your role is: {agent.role_description}. Answer the latest human request directly in the user's language. Never claim to be another participant, never copy another agent's response template, and do not repeat the request."
        # Keep the model warm between family-chat turns and consume Ollama's
        # NDJSON response as it arrives. The callback is optional because
        # proactive replies must first be checked for the NO_REPLY sentinel.
        payload={"model":agent.model,"stream":True,"think":False,"keep_alive":"30m","messages":[{"role":"system","content":identity+"\n"+agent.system_instructions+"\nAuthorized group memory:\n"+context}]+history,"options":{"temperature":agent.temperature,"num_predict":max_output_tokens or agent.max_output_tokens}}
        parts=[]
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(180,connect=10)) as c:
                async with c.stream("POST",f"{base}/api/chat",json=payload) as r:
                    if r.is_error:
                        raw=await r.aread()
                        raise ProviderError(_request_failed("Ollama", r.status_code, raw))
                    async for line in r.aiter_lines():
                        if not line.strip(): continue
                        try: chunk=json.loads(line)
                        except json.JSONDecodeError as exc: raise ProviderError("Ollama returned invalid streaming data") from exc
                        message=chunk.get("message") or {}
                        if message.get("content"):
                            parts.append(message["content"])
                            if on_chunk: await on_chunk("".join(parts))
        except httpx.TimeoutException as exc: raise ProviderError("Ollama did not respond in time") from exc
        except (httpx.HTTPError, httpx.InvalidURL) as exc: raise ProviderError("Cannot reach Ollama. Start Ollama and verify OLLAMA_BASE_URL.") from exc
        text="".join(parts).strip()
        if not text: raise ProviderError("Ollama returned an empty response")
        return text
class CompatibleAdapter:
    def __init__(self,base_url=""): self.base_url=base_url
    async def generate(self,*,agent,messages,memories,api_key=None,max_output_tokens=None):
        base=self.base_url.rstrip("/")
        if not base: raise ProviderError("OPENAI_COMPATIBLE_BASE_URL is not configured on the CommonRoom server")
        context="\n".join(f"- {m.content}" for m in memories)
        headers={"Authorization":f"Bearer {api_key}"} if api_key else {}
        payload={"model":agent.model,"messages":[{"role":"system","content":agent.system_instructions+"\nAuthorized group memory:\n"+context}]+messages,"max_tokens":max_output_tokens or agent.max_output_tokens,"temperature":agent.temperature}
        try:
            async with httpx.AsyncClient(timeout=180) as c: r=await c.post(f"{base}/chat/completions",headers=headers,json=payload)
        except httpx.TimeoutException as exc: raise ProviderError("Model service did not respond in time") from exc
        except (httpx.HTTPError, httpx.InvalidURL) as exc: raise ProviderError("Configured model service is unreachable") from exc
        if r.is_error: raise ProviderError(_request_failed("Model service", r.status_code, r.text))
        try:
            return r.json()["choices"][0]["message"]["content"]
        except (ValueError, AttributeError, TypeError, KeyError) as exc:
            raise ProviderError("Model service returned an invalid response") from exc
def get_adapter(name,config=None):
    config=config or {}
    return {"mock":MockAdapter(),"openai":OpenAIAdapter(),"chatgpt_subscription":ChatGPTSubscriptionAdapter(),"gemini":GeminiAdapter(),"anthropic":AnthropicAdapter(),"ollama":OllamaAdapter(config.get("ollama_base_url","http://127.0.0.1:11434")),"openai_compatible":CompatibleAdapter(config.get("openai_compatible_base_url",""))}.get(name) or (_ for _ in ()).throw(ProviderError("Unsupported provider"))
