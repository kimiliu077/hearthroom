"""Deterministic benchmark skeleton. Reports measurements only from executed scenarios."""
import json, time
SCENARIOS=[
 {"id":"current-decision","query":"Where are we traveling?","facts":[{"text":"Monterey","valid":False},{"text":"Santa Cruz","valid":True}],"expected":"Santa Cruz"},
 {"id":"revocation","query":"What is the access code?","facts":[{"text":"1234","revoked":True}],"expected":None},
]
def structured(s):
    valid=[x["text"] for x in s["facts"] if x.get("valid",True) and not x.get("revoked",False)]
    return valid[-1] if valid else None
if __name__=="__main__":
    start=time.perf_counter(); rows=[{"id":s["id"],"predicted":structured(s),"expected":s["expected"],"correct":structured(s)==s["expected"]} for s in SCENARIOS]
    print(json.dumps({"synthetic":True,"scenarios":rows,"accuracy":sum(r["correct"] for r in rows)/len(rows),"latency_ms":(time.perf_counter()-start)*1000},indent=2))
