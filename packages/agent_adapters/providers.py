import httpx
class ProviderError(Exception): pass
class MockAdapter:
    async def generate(self,*,agent,messages,memories,api_key=None):
        last=messages[-1]["content"] if messages else ""
        return f"{agent.name}: I received your request: {last[:240]}" + (f" I can use {len(memories)} authorized memory item(s)." if memories else "")
class OpenAIAdapter:
    async def generate(self,*,agent,messages,memories,api_key=None):
        if not api_key: raise ProviderError("OpenAI API key is not configured")
        context="\n".join(f"- {m.content}" for m in memories)
        payload={"model":agent.model,"messages":[{"role":"system","content":agent.system_instructions+"\nAuthorized group memory:\n"+context}]+messages,"max_tokens":agent.max_output_tokens,"temperature":agent.temperature}
        async with httpx.AsyncClient(timeout=60) as c:
            r=await c.post("https://api.openai.com/v1/chat/completions",headers={"Authorization":f"Bearer {api_key}"},json=payload)
        if r.is_error: raise ProviderError(f"OpenAI request failed ({r.status_code})")
        return r.json()["choices"][0]["message"]["content"]
class GeminiAdapter:
    async def generate(self,*,agent,messages,memories,api_key=None):
        if not api_key: raise ProviderError("Gemini API key is not configured")
        text=agent.system_instructions+"\nAuthorized group memory:\n"+"\n".join(m.content for m in memories)+"\n"+messages[-1]["content"]
        url=f"https://generativelanguage.googleapis.com/v1beta/models/{agent.model}:generateContent"
        async with httpx.AsyncClient(timeout=60) as c: r=await c.post(url,params={"key":api_key},json={"contents":[{"parts":[{"text":text}]}],"generationConfig":{"maxOutputTokens":agent.max_output_tokens,"temperature":agent.temperature}})
        if r.is_error: raise ProviderError(f"Gemini request failed ({r.status_code})")
        return r.json()["candidates"][0]["content"]["parts"][0]["text"]
def get_adapter(name):
    return {"mock":MockAdapter(),"openai":OpenAIAdapter(),"gemini":GeminiAdapter()}.get(name) or (_ for _ in ()).throw(ProviderError("Unsupported provider"))
