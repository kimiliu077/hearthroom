import json
import re
import httpx
class ProviderError(Exception): pass
class MockAdapter:
    async def generate(self,*,agent,messages,memories,api_key=None,max_output_tokens=None):
        last=messages[-1]["content"] if messages else ""
        return f"{agent.name}: I received your request: {last[:240]}" + (f" I can use {len(memories)} authorized memory item(s)." if memories else "")
class OpenAIAdapter:
    async def generate(self,*,agent,messages,memories,api_key=None,max_output_tokens=None):
        if not api_key: raise ProviderError("OpenAI API key is not configured")
        context="\n".join(f"- {m.content}" for m in memories)
        payload={"model":agent.model,"messages":[{"role":"system","content":agent.system_instructions+"\nAuthorized group memory:\n"+context}]+messages,"max_tokens":max_output_tokens or agent.max_output_tokens,"temperature":agent.temperature}
        async with httpx.AsyncClient(timeout=60) as c:
            r=await c.post("https://api.openai.com/v1/chat/completions",headers={"Authorization":f"Bearer {api_key}"},json=payload)
        if r.is_error: raise ProviderError(f"OpenAI request failed ({r.status_code})")
        return r.json()["choices"][0]["message"]["content"]
class GeminiAdapter:
    async def generate(self,*,agent,messages,memories,api_key=None,max_output_tokens=None):
        if not api_key: raise ProviderError("Gemini API key is not configured")
        text=agent.system_instructions+"\nAuthorized group memory:\n"+"\n".join(m.content for m in memories)+"\n"+messages[-1]["content"]
        url=f"https://generativelanguage.googleapis.com/v1beta/models/{agent.model}:generateContent"
        async with httpx.AsyncClient(timeout=60) as c: r=await c.post(url,params={"key":api_key},json={"contents":[{"parts":[{"text":text}]}],"generationConfig":{"maxOutputTokens":max_output_tokens or agent.max_output_tokens,"temperature":agent.temperature}})
        if r.is_error: raise ProviderError(f"Gemini request failed ({r.status_code})")
        return r.json()["candidates"][0]["content"]["parts"][0]["text"]
class AnthropicAdapter:
    async def generate(self,*,agent,messages,memories,api_key=None,max_output_tokens=None):
        if not api_key: raise ProviderError("Anthropic API key is not configured")
        context="\n".join(f"- {m.content}" for m in memories)
        payload={"model":agent.model,"system":agent.system_instructions+"\nAuthorized group memory:\n"+context,"messages":messages,"max_tokens":max_output_tokens or agent.max_output_tokens,"temperature":agent.temperature}
        async with httpx.AsyncClient(timeout=60) as c:
            r=await c.post("https://api.anthropic.com/v1/messages",headers={"x-api-key":api_key,"anthropic-version":"2023-06-01"},json=payload)
        if r.is_error: raise ProviderError(f"Anthropic request failed ({r.status_code})")
        return "".join(part.get("text","") for part in r.json().get("content",[]) if part.get("type")=="text")
class OllamaAdapter:
    def __init__(self,base_url="http://127.0.0.1:11434"): self.base_url=base_url
    async def generate(self,*,agent,messages,memories,api_key=None,max_output_tokens=None):
        base=self.base_url.rstrip("/")
        context="\n".join(f"- {m.content}" for m in memories)
        history=[]
        for message in messages[-10:]:
            item=dict(message)
            if item["role"]=="assistant": item["content"]="[Previous message from a different AI participant; do not imitate its name or response template.]\n"+item["content"]
            history.append(item)
        if history and history[-1]["role"]=="user": history[-1]["content"]=re.sub(rf"@{re.escape(agent.name)}\b", "", history[-1]["content"], flags=re.IGNORECASE).strip()
        identity=f"You are {agent.name}, a participant in a group conversation. Your role is: {agent.role_description}. Answer the latest human request directly in the user's language. Never claim to be another participant, never copy another agent's response template, and do not repeat the request."
        # Ollama 0.40.x can return `unexpected EOF` for non-streaming chat
        # responses. NDJSON streaming works across older and newer Ollama
        # versions, so collect the content chunks before returning to callers.
        payload={"model":agent.model,"stream":True,"think":False,"messages":[{"role":"system","content":identity+"\n"+agent.system_instructions+"\nAuthorized group memory:\n"+context}]+history,"options":{"temperature":agent.temperature,"num_predict":max_output_tokens or agent.max_output_tokens}}
        try:
            async with httpx.AsyncClient(timeout=120) as c: r=await c.post(f"{base}/api/chat",json=payload)
        except httpx.HTTPError as exc: raise ProviderError("Cannot reach Ollama. Start Ollama and verify OLLAMA_BASE_URL.") from exc
        if r.is_error: raise ProviderError(f"Ollama request failed ({r.status_code})")
        parts=[]
        for line in r.text.splitlines():
            if not line.strip(): continue
            try: chunk=json.loads(line)
            except json.JSONDecodeError as exc: raise ProviderError("Ollama returned invalid streaming data") from exc
            message=chunk.get("message") or {}
            if message.get("content"): parts.append(message["content"])
        text="".join(parts).strip()
        if not text: raise ProviderError("Ollama returned an empty response")
        return text
class CompatibleAdapter:
    def __init__(self,base_url="",server_key=None,hosted=False): self.base_url=base_url; self.server_key=server_key; self.hosted=hosted
    async def generate(self,*,agent,messages,memories,api_key=None,max_output_tokens=None):
        label="HOSTED_MODEL" if self.hosted else "OPENAI_COMPATIBLE"
        base=self.base_url.rstrip("/")
        key=self.server_key if self.hosted else api_key
        if not base: raise ProviderError(f"{label}_BASE_URL is not configured on the CommonRoom server")
        context="\n".join(f"- {m.content}" for m in memories)
        headers={"Authorization":f"Bearer {key}"} if key else {}
        payload={"model":agent.model,"messages":[{"role":"system","content":agent.system_instructions+"\nAuthorized group memory:\n"+context}]+messages,"max_tokens":max_output_tokens or agent.max_output_tokens,"temperature":agent.temperature}
        try:
            async with httpx.AsyncClient(timeout=120) as c: r=await c.post(f"{base}/chat/completions",headers=headers,json=payload)
        except httpx.HTTPError as exc: raise ProviderError("Configured model service is unreachable") from exc
        if r.is_error: raise ProviderError(f"Model service request failed ({r.status_code})")
        return r.json()["choices"][0]["message"]["content"]
def get_adapter(name,config=None):
    config=config or {}
    return {"mock":MockAdapter(),"openai":OpenAIAdapter(),"gemini":GeminiAdapter(),"anthropic":AnthropicAdapter(),"ollama":OllamaAdapter(config.get("ollama_base_url","http://127.0.0.1:11434")),"openai_compatible":CompatibleAdapter(config.get("openai_compatible_base_url","")),"commonroom_hosted":CompatibleAdapter(config.get("hosted_model_base_url",""),config.get("hosted_model_api_key"),hosted=True)}.get(name) or (_ for _ in ()).throw(ProviderError("Unsupported provider"))
