import asyncio, re
from datetime import datetime, timezone
from collections import defaultdict
from fastapi import FastAPI, Depends, HTTPException, WebSocket, WebSocketDisconnect, Request
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError
from .config import settings
from .db import get_db, SessionLocal
from .models import *
from .schemas import *
from .security import *
from packages.groupstate import GroupState
from packages.agent_adapters import get_adapter, ProviderError

app=FastAPI(title="CommonRoom API",version="0.1.0")
app.add_middleware(CORSMiddleware,allow_origins=settings.cors_origins.split(","),allow_credentials=True,allow_methods=["*"],allow_headers=["*"])

class Hub:
    def __init__(self): self.clients=defaultdict(set)
    async def connect(self,g,ws): await ws.accept(); self.clients[g].add(ws)
    def remove(self,g,ws): self.clients[g].discard(ws)
    async def emit(self,g,event):
        dead=[]
        for ws in self.clients[g]:
            try: await ws.send_json(event)
            except Exception: dead.append(ws)
        for ws in dead: self.remove(g,ws)
hub=Hub(); running={}

def out(o):
    d={c.name:getattr(o,c.name) for c in o.__table__.columns}
    return d
def agent_out(a):
    d=out(a); d.pop("encrypted_api_key",None); d["credential_configured"]=bool(a.encrypted_api_key); return d
def audit(db,actor,action,obj,detail={}): db.add(AuditLog(actor_id=actor,action=action,resource_type=obj.__class__.__name__,resource_id=obj.id,detail=detail))
def poll_out(db,poll,user_id):
    options=db.query(PollOption).filter_by(poll_id=poll.id).order_by(PollOption.position).all()
    votes=db.query(PollVote).filter_by(poll_id=poll.id).all()
    mine={vote.option_id for vote in votes if vote.user_id==user_id}
    return {**out(poll),"options":[{**out(option),"votes":sum(v.option_id==option.id for v in votes),"selected":option.id in mine} for option in options],"total_voters":len({vote.user_id for vote in votes}),"selected_option_ids":sorted(mine)}

@app.get("/health")
def health(): return {"status":"ok"}
@app.post("/auth/register")
def register(x:Register,db:Session=Depends(get_db)):
    if db.query(User).filter_by(email=x.email.lower()).first(): raise HTTPException(409,"Email already registered")
    u=User(email=x.email.lower(),display_name=x.display_name,password_hash=hash_password(x.password)); db.add(u); db.commit(); return {"access_token":token_for(u),"user":out(u)}
@app.post("/auth/login")
def login(x:Login,db:Session=Depends(get_db)):
    u=db.query(User).filter_by(email=x.email.lower()).first()
    if not u or not verify_password(x.password,u.password_hash): raise HTTPException(401,"Invalid credentials")
    return {"access_token":token_for(u),"user":out(u)}
@app.post("/auth/logout-all")
def logout_all(u:User=Depends(current_user),db:Session=Depends(get_db)):
    u.token_version+=1; audit(db,u.id,"sessions.revoked",u); db.commit(); return {"ok":True}

@app.get("/groups")
def groups(u:User=Depends(current_user),db:Session=Depends(get_db)):
    result=[]
    memberships=db.query(Membership).filter_by(user_id=u.id,active=True).all()
    for membership in memberships:
        group=db.get(Group,membership.group_id)
        if not group: continue
        read=db.query(GroupReadState).filter_by(group_id=group.id,user_id=u.id).first()
        unread=db.query(Message).filter(Message.group_id==group.id,Message.sender_id!=u.id).filter(Message.created_at > read.last_read_at if read else True).count()
        item=out(group); item["unread_count"]=unread; result.append(item)
    return result
@app.post("/groups",status_code=201)
def create_group(x:GroupIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    g=Group(name=x.name,created_by=u.id); db.add(g); db.flush(); db.add(Membership(group_id=g.id,user_id=u.id,role="owner")); audit(db,u.id,"group.created",g); db.commit(); return out(g)
@app.post("/groups/{gid}/members")
def invite(gid:str,x:InviteIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    m=require_member(db,u.id,gid)
    if m.role!="owner": raise HTTPException(403,"Owner role required")
    target=db.query(User).filter_by(email=x.email.lower()).first()
    if not target: raise HTTPException(404,"User must register first")
    existing=db.query(Membership).filter_by(group_id=gid,user_id=target.id).first()
    if existing: existing.active=True
    else: db.add(Membership(group_id=gid,user_id=target.id))
    db.commit(); return {"ok":True}
@app.delete("/groups/{gid}/members/{user_id}")
def remove_member(gid,user_id,u:User=Depends(current_user),db:Session=Depends(get_db)):
    m=require_member(db,u.id,gid)
    if m.role!="owner": raise HTTPException(403,"Owner role required")
    target=require_member(db,user_id,gid); target.active=False; target_user=db.get(User,user_id); target_user.token_version+=1; audit(db,u.id,"member.removed",target); db.commit(); return {"ok":True}
@app.get("/groups/{gid}/context")
def context(gid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    members=db.query(User).join(Membership,Membership.user_id==User.id).filter(Membership.group_id==gid,Membership.active==True).all()
    agents=db.query(Agent).join(GroupAgent,GroupAgent.agent_id==Agent.id).filter(GroupAgent.group_id==gid,GroupAgent.active==True).all()
    decisions=[]
    for decision in db.query(Decision).filter_by(group_id=gid).order_by(Decision.created_at.desc()).all():
        item=out(decision)
        item["confirmed_count"]=db.query(Approval).filter_by(decision_id=decision.id,approved=True).count()
        item["people_count"]=len(members)
        decisions.append(item)
    return {"members":[{"id":x.id,"display_name":x.display_name} for x in members],"agents":[agent_out(x) for x in agents],"memories":[out(x) for x in GroupState(db).visible_to_human(u.id,gid)],"decisions":decisions,"actions":[out(x) for x in db.query(ActionItem).filter_by(group_id=gid).all()],"polls":[poll_out(db,poll,u.id) for poll in db.query(Poll).filter_by(group_id=gid).order_by(Poll.created_at.desc()).all()]}

@app.post("/groups/{gid}/read")
def mark_group_read(gid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    state=db.query(GroupReadState).filter_by(group_id=gid,user_id=u.id).first()
    if state: state.last_read_at=datetime.now(timezone.utc)
    else: db.add(GroupReadState(group_id=gid,user_id=u.id,last_read_at=datetime.now(timezone.utc)))
    db.commit(); return {"ok":True}

@app.post("/groups/{gid}/polls",status_code=201)
def create_poll(gid,x:PollIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    if not x.question.strip(): raise HTTPException(422,"Poll question cannot be empty")
    options=[]
    seen=set()
    for label in x.options:
        value=label.strip()
        key=value.casefold()
        if not value or key in seen: raise HTTPException(422,"Poll options must be unique and non-empty")
        seen.add(key); options.append(value)
    poll=Poll(group_id=gid,question=x.question.strip(),creator_id=u.id,allow_multiple=x.allow_multiple); db.add(poll); db.flush()
    for position,label in enumerate(options): db.add(PollOption(poll_id=poll.id,label=label,position=position))
    audit(db,u.id,"poll.created",poll,{"option_count":len(options)}); db.commit(); return poll_out(db,poll,u.id)

@app.post("/polls/{pid}/vote")
def vote_poll(pid,x:PollVoteIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    poll=db.get(Poll,pid)
    if not poll: raise HTTPException(404,"Poll not found")
    require_member(db,u.id,poll.group_id)
    option_ids=list(dict.fromkeys(x.option_ids))
    if not poll.allow_multiple and len(option_ids)!=1: raise HTTPException(422,"Choose one option")
    options=db.query(PollOption).filter(PollOption.poll_id==pid,PollOption.id.in_(option_ids)).all()
    if len(options)!=len(option_ids): raise HTTPException(422,"Poll option not found")
    db.query(PollVote).filter_by(poll_id=pid,user_id=u.id).delete(synchronize_session=False)
    for option in options: db.add(PollVote(poll_id=pid,option_id=option.id,user_id=u.id))
    audit(db,u.id,"poll.voted",poll,{"option_ids":option_ids}); db.commit(); return poll_out(db,poll,u.id)

@app.post("/agents",status_code=201)
def create_agent(x:AgentIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    if x.provider not in {"mock","openai","gemini","anthropic","ollama","openai_compatible","commonroom_hosted"}: raise HTTPException(422,"Unsupported provider")
    if x.provider=="commonroom_hosted" and not settings.hosted_model_base_url: raise HTTPException(503,"CommonRoom-hosted models are not enabled on this server")
    a=Agent(owner_id=u.id,name=x.name,provider=x.provider,model=x.model,role_description=x.role_description,system_instructions=x.system_instructions,max_output_tokens=min(x.max_output_tokens,4096),temperature=x.temperature,encrypted_api_key=cipher().encrypt(x.api_key.encode()).decode() if x.api_key else None); db.add(a); db.commit(); return agent_out(a)
@app.get("/agents")
def list_agents(u:User=Depends(current_user),db:Session=Depends(get_db)): return [agent_out(a) for a in db.query(Agent).filter_by(owner_id=u.id).order_by(Agent.name).all()]
@app.patch("/agents/{aid}")
def update_agent(aid:str,x:AgentPatch,u:User=Depends(current_user),db:Session=Depends(get_db)):
    a=db.get(Agent,aid)
    if not a or a.owner_id!=u.id: raise HTTPException(404,"Agent not found")
    for key in ("name","role_description","system_instructions","temperature"):
        value=getattr(x,key)
        if value is not None:setattr(a,key,value)
    if x.max_output_tokens is not None:a.max_output_tokens=min(x.max_output_tokens,4096)
    if x.api_key is not None:a.encrypted_api_key=cipher().encrypt(x.api_key.encode()).decode() if x.api_key else None
    audit(db,u.id,"agent.updated",a); db.commit(); return agent_out(a)
@app.post("/groups/{gid}/agents")
def attach_agent(gid,x:AttachAgent,u:User=Depends(current_user),db:Session=Depends(get_db)):
    m=require_member(db,u.id,gid); a=db.get(Agent,x.agent_id)
    if m.role!="owner" or not a or a.owner_id!=u.id: raise HTTPException(403,"Owner and agent ownership required")
    existing=db.query(GroupAgent).filter_by(group_id=gid,agent_id=a.id).first()
    if existing: existing.active=True; existing.can_read_group_memory=x.can_read_group_memory
    else: db.add(GroupAgent(group_id=gid,agent_id=a.id,can_read_group_memory=x.can_read_group_memory))
    db.commit(); return {"ok":True}
@app.delete("/groups/{gid}/agents/{aid}")
def detach_agent(gid,aid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    m=require_member(db,u.id,gid)
    if m.role!="owner":raise HTTPException(403,"Owner role required")
    link=db.query(GroupAgent).filter_by(group_id=gid,agent_id=aid,active=True).first()
    if not link:raise HTTPException(404,"Attached agent not found")
    link.active=False; db.commit(); return {"ok":True}

@app.get("/groups/{gid}/messages")
def messages(gid,q:str|None=None,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); query=db.query(Message).filter_by(group_id=gid)
    if q:query=query.filter(Message.content.ilike(f"%{q[:200]}%"))
    return [out(x) for x in query.order_by(Message.created_at).limit(500).all()]
@app.patch("/groups/{gid}/messages/{mid}")
async def edit_message(gid,mid,x:MessagePatch,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); m=db.get(Message,mid)
    if not m or m.group_id!=gid or m.sender_type!="human" or m.sender_id!=u.id:raise HTTPException(404,"Editable message not found")
    m.content=x.content; db.commit(); payload=out(m); await hub.emit(gid,{"type":"message.updated","data":payload}); return payload
@app.delete("/groups/{gid}/messages/{mid}")
async def delete_message(gid,mid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); m=db.get(Message,mid)
    if not m or m.group_id!=gid or m.sender_type!="human" or m.sender_id!=u.id:raise HTTPException(404,"Deletable message not found")
    db.delete(m); db.commit(); await hub.emit(gid,{"type":"message.deleted","id":mid}); return {"ok":True}
@app.post("/groups/{gid}/messages",status_code=201)
async def send_message(gid,x:MessageIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    if x.client_request_id:
        old=db.query(Message).filter_by(group_id=gid,sender_id=u.id,client_request_id=x.client_request_id).first()
        if old:return out(old)
    m=Message(group_id=gid,sender_type="human",sender_id=u.id,content=x.content,client_request_id=x.client_request_id); db.add(m); db.commit(); await hub.emit(gid,{"type":"message","data":out(m)})
    names=re.findall(r"@([\w-]+)",x.content)
    agents=db.query(Agent).join(GroupAgent,GroupAgent.agent_id==Agent.id).filter(GroupAgent.group_id==gid,GroupAgent.active==True).all()
    selected=[a for a in agents if a.name.lower() in {n.lower() for n in names}][:4]
    for a in selected:
        key=f"{gid}:{a.id}"
        if key not in running: running[key]=asyncio.create_task(run_agent(gid,a.id,m.id,u.id))
    return out(m)
async def run_agent(gid,aid,mid,requester):
    key=f"{gid}:{aid}"
    await hub.emit(gid,{"type":"agent.started","agent_id":aid})
    try:
        with SessionLocal() as db:
            a=db.get(Agent,aid); src=db.get(Message,mid); require_member(db,requester,gid)
            memories=GroupState(db).visible_to_agent(aid,gid)
            msgs=db.query(Message).filter_by(group_id=gid).order_by(Message.created_at.desc()).limit(20).all()[::-1]
            api_key=cipher().decrypt(a.encrypted_api_key.encode()).decode() if a.encrypted_api_key else None
            text=await get_adapter(a.provider,{"ollama_base_url":settings.ollama_base_url,"openai_compatible_base_url":settings.openai_compatible_base_url,"hosted_model_base_url":settings.hosted_model_base_url,"hosted_model_api_key":settings.hosted_model_api_key}).generate(agent=a,messages=[{"role":"assistant" if z.sender_type=="agent" else "user","content":z.content} for z in msgs],memories=memories,api_key=api_key)
            assembled=""
            for word in text.split(" "):
                assembled+=(" " if assembled else "")+word
                await hub.emit(gid,{"type":"agent.chunk","agent_id":aid,"content":assembled})
                await asyncio.sleep(.001)
            reply=Message(group_id=gid,sender_type="agent",sender_id=aid,content=text); db.add(reply); db.commit(); payload=out(reply)
        await hub.emit(gid,{"type":"message","data":payload})
    except asyncio.CancelledError:
        await hub.emit(gid,{"type":"agent.cancelled","agent_id":aid})
    except Exception as e:
        safe=str(e) if isinstance(e,ProviderError) else "Agent generation failed"
        await hub.emit(gid,{"type":"agent.error","agent_id":aid,"error":safe})
    finally: running.pop(key,None); await hub.emit(gid,{"type":"agent.stopped","agent_id":aid})
@app.delete("/groups/{gid}/generations/{aid}")
def cancel(gid,aid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); task=running.get(f"{gid}:{aid}")
    if task and hasattr(task,"cancel"):task.cancel()
    return {"ok":True}

@app.post("/demo/bootstrap",status_code=201)
def demo_bootstrap(u:User=Depends(current_user),db:Session=Depends(get_db)):
    if not settings.demo_mode:
        raise HTTPException(404,"Demo mode is disabled")
    existing=db.query(Group).join(Membership,Membership.group_id==Group.id).filter(Membership.user_id==u.id,Group.name=="CommonRoom Demo").first()
    if existing:return out(existing)
    g=Group(name="CommonRoom Demo",created_by=u.id); db.add(g); db.flush(); db.add(Membership(group_id=g.id,user_id=u.id,role="owner"))
    for name,role in (("Planner","Turns ideas into a simple plan"),("Critic","Checks the plan for missed details and different preferences")):
        a=Agent(owner_id=u.id,name=name,provider="mock",model="deterministic",role_description=role,system_instructions=f"You are {name}. {role}. Be concise."); db.add(a); db.flush(); db.add(GroupAgent(group_id=g.id,agent_id=a.id,can_read_group_memory=True))
    db.add(Memory(content="Plans should respect everyone's preferences. People make the final call.",owner_id=u.id,group_id=g.id,visibility="group"))
    d=Decision(group_id=g.id,title="Plan a small get-together",description="Choose a day, place, and one simple next step together.",creator_id=u.id,state="PROPOSED",approval_policy="all_humans"); db.add(d); db.flush(); db.add(DecisionHistory(decision_id=d.id,version=1,state=d.state,actor_id=u.id,detail={"demo":True})); db.add(ActionItem(group_id=g.id,decision_id=d.id,title="Suggest a day that works for everyone",owner_id=u.id,created_by=u.id)); db.add(Message(group_id=g.id,sender_type="human",sender_id=u.id,kind="system",content="Welcome! Try: @Planner help us make a simple plan, then ask @Critic what we may have missed.")); audit(db,u.id,"demo.created",g); db.commit(); return out(g)

@app.websocket("/ws/groups/{gid}")
async def ws(ws:WebSocket,gid:str,token:str):
    try:
        p=decode_token(token)
        with SessionLocal() as db:
            u=db.get(User,p["sub"])
            if not u or u.token_version!=p.get("tv"): raise HTTPException(401)
            require_member(db,u.id,gid)
        await hub.connect(gid,ws)
        while True:
            value=await ws.receive_text()
            if value=="ping": await ws.send_json({"type":"pong"})
    except (WebSocketDisconnect,HTTPException):
        hub.remove(gid,ws)
        if ws.client_state.name!="DISCONNECTED": await ws.close()

@app.post("/memories",status_code=201)
def add_memory(x:MemoryIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    if x.visibility not in {"personal","group","agent_private"}: raise HTTPException(422,"Invalid visibility")
    if x.visibility=="group": require_member(db,u.id,x.group_id)
    if x.visibility=="agent_private" and not x.agent_id: raise HTTPException(422,"agent_id required")
    if x.client_request_id:
        old=db.query(Memory).filter_by(owner_id=u.id,client_request_id=x.client_request_id).first()
        if old:return out(old)
    m=Memory(content=x.content,owner_id=u.id,group_id=x.group_id,visibility=x.visibility,agent_id=x.agent_id,source_message_id=x.source_message_id,permissions=x.permissions,client_request_id=x.client_request_id); db.add(m); db.flush(); audit(db,u.id,"memory.created",m); db.commit(); return out(m)
@app.get("/memories")
def memories(group_id:str|None=None,u:User=Depends(current_user),db:Session=Depends(get_db)): return [out(x) for x in GroupState(db).visible_to_human(u.id,group_id)]
@app.patch("/memories/{mid}")
def edit_memory(mid,x:MemoryPatch,u:User=Depends(current_user),db:Session=Depends(get_db)):
    m=db.get(Memory,mid)
    if not m or m.owner_id!=u.id: raise HTTPException(404,"Memory not found")
    if x.content is not None:m.content=x.content
    if x.validity is not None:m.validity=x.validity
    if x.permissions is not None:m.permissions=x.permissions
    m.version+=1; audit(db,u.id,"memory.updated",m,{"version":m.version}); db.commit(); return out(m)
@app.delete("/memories/{mid}")
def revoke_memory(mid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    m=db.get(Memory,mid)
    if not m or m.owner_id!=u.id: raise HTTPException(404,"Memory not found")
    m.revoked=True; m.version+=1; audit(db,u.id,"memory.revoked",m); db.commit(); return {"ok":True,"warning":"Revocation prevents future retrieval; it cannot recall data already sent externally."}

@app.post("/groups/{gid}/decisions",status_code=201)
def propose(gid,x:DecisionIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); d=Decision(group_id=gid,title=x.title,description=x.description,creator_id=u.id,approval_policy=x.approval_policy,source_message_ids=x.source_message_ids); db.add(d); db.flush(); db.add(DecisionHistory(decision_id=d.id,version=1,state=d.state,actor_id=u.id,detail={})); audit(db,u.id,"decision.proposed",d); db.commit(); return out(d)
@app.post("/decisions/{did}/approve")
def approve(did,x:ApprovalIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    d=db.get(Decision,did)
    if not d: raise HTTPException(404,"Decision not found")
    require_member(db,u.id,d.group_id)
    a=db.query(Approval).filter_by(decision_id=did,user_id=u.id).first()
    if a:a.approved=x.approved
    else:db.add(Approval(decision_id=did,user_id=u.id,approved=x.approved))
    try: db.flush()
    except IntegrityError:
        # A concurrent identical request won the unique key race. Re-read and
        # apply the requested value; this makes approvals idempotent.
        db.rollback(); d=db.get(Decision,did); a=db.query(Approval).filter_by(decision_id=did,user_id=u.id).one(); a.approved=x.approved; db.flush()
    humans=db.query(Membership).filter_by(group_id=d.group_id,active=True).count(); approvals=db.query(Approval).filter_by(decision_id=did,approved=True).count()
    d.state="APPROVED" if (d.approval_policy=="all_humans" and approvals>=humans) or (d.approval_policy=="majority" and approvals>humans/2) else "DISCUSSING"; d.version+=1; db.add(DecisionHistory(decision_id=d.id,version=d.version,state=d.state,actor_id=u.id,detail={"approved":x.approved})); audit(db,u.id,"decision.vote",d); db.commit(); return out(d)
@app.post("/decisions/{did}/supersede",status_code=201)
def supersede(did,x:SupersedeIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    old=db.get(Decision,did)
    if not old: raise HTTPException(404,"Decision not found")
    require_member(db,u.id,old.group_id)
    new=Decision(group_id=old.group_id,title=x.replacement_title,description=x.replacement_description,creator_id=u.id,approval_policy=old.approval_policy); db.add(new); db.flush(); old.state="SUPERSEDED"; old.superseded_by_id=new.id; old.version+=1; db.add_all([DecisionHistory(decision_id=old.id,version=old.version,state=old.state,actor_id=u.id,detail={"superseded_by":new.id}),DecisionHistory(decision_id=new.id,version=1,state=new.state,actor_id=u.id,detail={"replaces":old.id})]); audit(db,u.id,"decision.superseded",old); db.commit(); return out(new)
@app.post("/groups/{gid}/actions",status_code=201)
def action(gid,x:ActionIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); a=ActionItem(group_id=gid,decision_id=x.decision_id,title=x.title,owner_id=x.owner_id,due_at=x.due_at,created_by=u.id); db.add(a); db.commit(); return out(a)
@app.patch("/actions/{aid}")
def action_update(aid,x:ActionPatch,u:User=Depends(current_user),db:Session=Depends(get_db)):
    a=db.get(ActionItem,aid)
    if not a:raise HTTPException(404)
    require_member(db,u.id,a.group_id)
    if x.status not in {"OPEN","IN_PROGRESS","DONE","CANCELLED"}:raise HTTPException(422)
    a.status=x.status; db.commit(); return out(a)
