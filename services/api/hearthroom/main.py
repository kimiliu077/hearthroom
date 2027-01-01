import asyncio, re, os, json, hashlib, hmac, secrets, socket, struct, logging, time
from datetime import datetime, timezone, timedelta
from collections import defaultdict
from pathlib import Path
from urllib.parse import quote
from fastapi import FastAPI, Depends, HTTPException, WebSocket, WebSocketDisconnect, Request, Response, UploadFile, File, Form, BackgroundTasks
from starlette.websockets import WebSocketDisconnected
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.encoders import jsonable_encoder
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError
from sqlalchemy import func
from .config import settings
from .db import get_db, SessionLocal
from .models import *
from .schemas import *
from .security import *
from .limits import client_key, require_limit, consume_ai_budget, quota_lock
from .mailer import send_account_email, smtp_configured
from .chatgpt_subscription import ChatGPTOAuthError, REQUIRED_SCOPE, access_token_for, discover_models, encrypt as encrypt_chatgpt, decrypt as decrypt_chatgpt, revoke_connection, subject_hash, validate_id_token
from packages.groupstate import GroupState
from packages.agent_adapters import get_adapter, ProviderError

app=FastAPI(
    title="Hearthroom API",
    version="0.1.0",
    docs_url=None if settings.environment.lower()=="production" else "/docs",
    redoc_url=None if settings.environment.lower()=="production" else "/redoc",
    openapi_url=None if settings.environment.lower()=="production" else "/openapi.json",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in settings.cors_origins.split(",") if origin.strip()],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.middleware("http")
async def abuse_protection(request: Request, call_next):
    # Authentication endpoints are the only unauthenticated state-changing
    # endpoints. The per-user limits below protect authenticated expensive work.
    auth_paths={"/auth/login", "/auth/register", "/auth/invitations/inspect", "/auth/verification/request", "/auth/password/forgot", "/auth/password/reset"}
    if request.url.path in auth_paths and request.method == "POST":
        try:
            with SessionLocal() as db:
                is_registration=request.url.path.endswith("/register")
                # The E2E suite registers ~60 users in ~5 minutes from one
                # IP. The production 20/minute registration cap uses fixed
                # clock-minute windows, so a burst of fast tests tripped it
                # and failed one random test per run at the register step
                # with a 429 no timeout could outlast. The test environment
                # has no abuse to stop, so it gets a generous cap;
                # production keeps 20.
                # Same story for login: the E2E suite signs in far more
                # than the production 10/minute from one IP (CI a-e
                # shard tripped 429s on 2026-12-13), so test gets 200
                # for every auth path; production keeps register 20 /
                # everything else 10.
                if settings.environment.lower()=="test": auth_limit=200
                else: auth_limit=20 if is_registration else 10
                require_limit(db, f"auth:{request.url.path}:{client_key(request)}", auth_limit, 60, "Too many authentication attempts")
                db.commit()
        except HTTPException as exc:
            with SessionLocal() as event_db:
                security_event(event_db,request,"auth.rate_limited","blocked",detail={"path":request.url.path})
                event_db.commit()
            return JSONResponse({"detail": exc.detail}, status_code=exc.status_code, headers=exc.headers)
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        origin=request.headers.get("origin")
        allowed={value.strip() for value in settings.cors_origins.split(",") if value.strip()}
        cookie_authenticated=bool(request.cookies.get("cr_session") and not request.headers.get("authorization") and request.url.path not in auth_paths)
        if (origin and origin not in allowed) or (cookie_authenticated and not origin):
            return JSONResponse({"detail":"Cross-origin request denied"},status_code=403)
    return await call_next(request)

class Hub:
    def __init__(self): self.clients=defaultdict(set)
    async def connect(self,g,ws,user_id): self.clients[g].add((ws,user_id))
    def cleanup(self,g,ws):
        clients=self.clients.get(g)
        if not clients: return
        for client in list(clients):
            if client[0] is ws: clients.discard(client)
        if not clients: self.clients.pop(g,None)
    async def emit(self,g,event):
        dead=[]
        # Message payloads come from out(), which carries raw datetimes
        # (created_at etc.): REST responses survive because FastAPI's
        # jsonable_encoder converts them, but a raw send_json raises
        # TypeError here — and the except below then discards the client
        # as "dead". That single bad message event silently killed every
        # realtime subscription, so no agent.started/error/stopped ever
        # reached any client (failures only surfaced via the 180s
        # frontend timeout). Serialize datetimes to ISO first.
        text=json.dumps(event,default=lambda o: o.isoformat() if isinstance(o,datetime) else str(o))
        for ws,user_id in list(self.clients.get(g,set())):
            try: await ws.send_text(text)
            except Exception: dead.append((ws,user_id))
        for client in dead: self.clients[g].discard(client)
        if not self.clients[g]: self.clients.pop(g,None)
    async def disconnect_user(self,g,user_id):
        targets=[client for client in self.clients[g] if client[1]==user_id]
        for ws,_ in targets:
            try: await ws.close(code=1008,reason="Room access removed")
            except Exception: pass
            self.clients[g].discard((ws,user_id))
        if not self.clients[g]: self.clients.pop(g,None)
    async def disconnect_user_everywhere(self,user_id):
        for group_id in list(self.clients):
            await self.disconnect_user(group_id,user_id)
# Generation diagnostics: server-side only, read with
# `docker compose -f docker-compose.prod.yml logs -f api` on the VPS.
# These logs deliberately contain no message content, prompts, or keys:
# only ids, provider/model, stage, elapsed time, chunk counts, text
# lengths, and error types/statuses, so a stuck run can be located to
# one stage (never spawned / provider never returned / reply not saved).
gen_log = logging.getLogger("hearthroom.generation")
if not gen_log.handlers:
    _h = logging.StreamHandler()
    _h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    gen_log.addHandler(_h)
gen_log.setLevel(logging.INFO)
gen_log.propagate = False
hub=Hub(); running={}; running_requesters={}; pending_mentions={}
ai_slots=asyncio.Semaphore(settings.max_concurrent_ai_runs)

class GenerationAuthorizationExpired(Exception):
    pass

def cancel_generations_for_user(user_id:str,group_id:str|None=None)->None:
    for key,requester_id in list(running_requesters.items()):
        if requester_id==user_id and (group_id is None or key.startswith(f"{group_id}:")):
            task=running.get(key)
            if task and hasattr(task,"cancel"): task.cancel()

def cancel_generations_for_group(group_id:str)->None:
    for key,task in list(running.items()):
        if key.startswith(f"{group_id}:") and hasattr(task,"cancel"): task.cancel()

def cancel_generations_for_agents(agent_ids:set[str])->None:
    if not agent_ids: return
    for key,task in list(running.items()):
        if key.rsplit(":",1)[-1] in agent_ids and hasattr(task,"cancel"): task.cancel()

GENERATION_TIMEOUT_SECONDS = 180

async def bounded_generate(adapter, **kwargs):
    try:
        await asyncio.wait_for(ai_slots.acquire(), timeout=15)
    except asyncio.TimeoutError as exc:
        raise ProviderError("AI server is busy; try again shortly") from exc
    try:
        # A generation must never hang forever: provider timeouts (180s)
        # do not cover every stall, and a hung task also blocks later
        # mentions of the same agent, since the send path skips agents
        # already in `running`. This ceiling turns any such stall into a
        # visible error and frees the slot.
        return await asyncio.wait_for(adapter.generate(**kwargs), timeout=GENERATION_TIMEOUT_SECONDS)
    except asyncio.TimeoutError as exc:
        raise ProviderError("Generation timed out; try again") from exc
    finally:
        ai_slots.release()

def adapter_config():
    return {
        "ollama_base_url": settings.ollama_base_url,
        "openai_compatible_base_url": settings.openai_compatible_base_url,
    }

async def provider_credential(db:Session,agent:Agent)->str|None:
    if agent.provider != "chatgpt_subscription":
        return cipher().decrypt(agent.encrypted_api_key.encode()).decode() if agent.encrypted_api_key else None
    connection=db.query(ChatGPTConnection).filter_by(user_id=agent.owner_id).first()
    if not connection: raise ProviderError("The Agent owner must connect ChatGPT first")
    require_limit(db,f"chatgpt_subscription:{agent.owner_id}",settings.chatgpt_subscription_daily_requests_per_user,86400,"Daily ChatGPT Subscription request budget reached")
    expiry=connection.expires_at.replace(tzinfo=timezone.utc) if connection.expires_at and connection.expires_at.tzinfo is None else connection.expires_at
    locked=False
    if not expiry or expiry<=datetime.now(timezone.utc)+timedelta(minutes=2):
        connection=db.query(ChatGPTConnection).filter_by(user_id=agent.owner_id).with_for_update().populate_existing().first(); locked=True
    try:
        token=await access_token_for(db,connection)
        if locked: db.commit()
        return token
    except ChatGPTOAuthError as exc: raise ProviderError(str(exc)) from exc

def _utc(dt):
    # sqlite drops tzinfo on read even for DateTime(timezone=True)
    # columns, so datetimes come back naive; a naive ISO string is
    # parsed as browser-local time by `new Date(...)`. Everything the
    # API stores is UTC, so attach UTC when the offset is missing.
    # Postgres (timestamptz) already returns aware values: no-op there.
    if dt is None: return None
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
def out(o):
    d={}
    for c in o.__table__.columns:
        v=getattr(o,c.name)
        if isinstance(v,datetime): v=_utc(v)
        d[c.name]=v
    return d
def admin_email_set(): return {value.strip().casefold() for value in settings.admin_emails.split(",") if value.strip()}
def is_admin(u:User)->bool: return u.email.casefold() in admin_email_set()
def user_out(u): return {"id":u.id,"email":u.email,"display_name":u.display_name,"email_verified":bool(u.email_verified_at),"is_admin":is_admin(u),"created_at":_utc(u.created_at)}
def agent_out(a):
    d=out(a); d.pop("encrypted_api_key",None); d["credential_configured"]=bool(a.encrypted_api_key); return d
def agent_room_out(a,viewer_id):
    if a.owner_id==viewer_id: return agent_out(a)
    return {"id":a.id,"owner_id":a.owner_id,"name":a.name,"provider":a.provider,"model":a.model,"role_description":a.role_description,"invocation_policy":a.invocation_policy}
def audit(db,actor,action,obj,detail={}): db.add(AuditLog(actor_id=actor,action=action,resource_type=obj.__class__.__name__,resource_id=obj.id,detail=detail))
def private_hash(value:str)->str: return hmac.new(settings.jwt_secret.encode(),value.casefold().encode(),hashlib.sha256).hexdigest()
def security_event(db:Session,request:Request,event_type:str,outcome:str,actor_id:str|None=None,subject:str|None=None,detail:dict|None=None):
    # Uvicorn accepts proxy metadata only from the private Caddy network, so
    # request.client is already the trusted effective client. Never parse a
    # user-supplied forwarding header here.
    remote=request.client.host if request.client else "unknown"
    user_agent=request.headers.get("user-agent","")[:500]
    db.add(SecurityEvent(event_type=event_type,outcome=outcome,actor_id=actor_id,subject_hash=private_hash(subject) if subject else None,client_hash=private_hash(f"{remote}|{user_agent}"),detail=detail or {}))
def require_admin(u:User=Depends(current_user))->User:
    if not is_admin(u): raise HTTPException(403,"Administrator access required")
    return u
def issue_account_token(db:Session,u:User,purpose:str,ttl:timedelta)->str:
    now=datetime.now(timezone.utc)
    db.query(AccountToken).filter_by(user_id=u.id,purpose=purpose,used_at=None).update({AccountToken.used_at:now},synchronize_session=False)
    raw=secrets.token_urlsafe(48)
    db.add(AccountToken(user_id=u.id,purpose=purpose,token_hash=hashlib.sha256(raw.encode()).hexdigest(),expires_at=now+ttl))
    return raw
def consume_account_token(db:Session,raw:str,purpose:str)->tuple[AccountToken,User]:
    row=db.query(AccountToken).filter_by(token_hash=hashlib.sha256(raw.encode()).hexdigest(),purpose=purpose,used_at=None).first()
    expiry=row.expires_at.replace(tzinfo=timezone.utc) if row and row.expires_at.tzinfo is None else (row.expires_at if row else None)
    if not row or not expiry or expiry<datetime.now(timezone.utc): raise HTTPException(400,"This link is invalid or expired")
    user=db.get(User,row.user_id)
    if not user: raise HTTPException(400,"This link is invalid or expired")
    return row,user
def deliver_account_email(email:str,purpose:str,token:str)->None:
    try: send_account_email(email,purpose,token)
    except Exception: pass
def poll_out(db,poll,user_id):
    options=db.query(PollOption).filter_by(poll_id=poll.id).order_by(PollOption.position).all()
    votes=db.query(PollVote).filter_by(poll_id=poll.id).all()
    mine={vote.option_id for vote in votes if vote.user_id==user_id}
    return {**out(poll),"options":[{**out(option),"votes":sum(v.option_id==option.id for v in votes),"selected":option.id in mine} for option in options],"total_voters":len({vote.user_id for vote in votes}),"selected_option_ids":sorted(mine)}
def attachment_out(a): return {"id":a.id,"name":a.original_name,"content_type":a.content_type,"size":a.size}
def notification_out(n): return {"id":n.id,"group_id":n.group_id,"message_id":n.message_id,"kind":n.kind,"preview":n.preview,"read_at":_utc(n.read_at),"created_at":_utc(n.created_at)}
def create_message_notifications(db,m):
    if m.sender_type!="human": return
    reply_target=db.get(Message,m.reply_to_id) if m.reply_to_id else None
    sender=db.get(User,m.sender_id)
    members=db.query(Membership).filter_by(group_id=m.group_id,active=True).all()
    for membership in members:
        if membership.user_id==m.sender_id: continue
        recipient=db.get(User,membership.user_id)
        pref=db.query(NotificationPreference).filter_by(group_id=m.group_id,user_id=membership.user_id).first()
        mentioned=bool(recipient and f"@{recipient.display_name}".lower() in m.content.lower())
        replied=bool(reply_target and reply_target.sender_id==membership.user_id)
        if not (mentioned or replied): continue
        if mentioned and pref and not pref.notify_mentions: continue
        kind="mention" if mentioned else "reply"
        label=sender.display_name if sender else "Someone"
        preview=f"{label} mentioned you: {m.content[:420]}" if mentioned else f"{label} replied to your message: {m.content[:420]}"
        db.add(Notification(group_id=m.group_id,user_id=membership.user_id,message_id=m.id,kind=kind,preview=preview))
def message_out(db,m):
    d=out(m)
    d["is_pinned"]=bool(getattr(m,"pinned_at",None))
    d["is_edited"]=bool(getattr(m,"edited_at",None))
    if getattr(m,"forwarded_from_id",None):
        original=db.get(Message,m.forwarded_from_id)
        if original and getattr(m,"group_id",None)==original.group_id:
            sender_name=None
            if original.sender_type=="agent":
                agent=db.get(Agent,original.sender_id)
                sender_name=agent.name if agent else None
            else:
                sender=db.get(User,original.sender_id)
                sender_name=sender.display_name if sender else None
            d["forwarded_from"]={"id":original.id,"content":original.content[:240],"sender_type":original.sender_type,"sender_name":sender_name}
    reply_to_id=getattr(m,"reply_to_id",None)
    if reply_to_id:
        parent=db.get(Message,reply_to_id)
        if parent and parent.group_id==m.group_id:
            d["reply_to"]={"id":parent.id,"sender_type":parent.sender_type,"sender_id":parent.sender_id,"content":parent.content[:240]}
    if m.attachment_id:
        a=db.get(Attachment,m.attachment_id)
        if a: d["attachment"]=attachment_out(a)
    reactions=db.query(Reaction).filter_by(message_id=m.id).all()
    d["reactions"]=[{"emoji":emoji,"count":sum(x.emoji==emoji for x in reactions)} for emoji in sorted({x.emoji for x in reactions})]
    return d
def messages_out_for_user(db,messages,user_id):
    ids=[message.id for message in messages]
    saved={row.message_id for row in db.query(SavedMessage).filter(SavedMessage.user_id==user_id,SavedMessage.message_id.in_(ids)).all()} if ids else set()
    feedback={row.message_id:row.rating for row in db.query(AgentFeedback).filter(AgentFeedback.user_id==user_id,AgentFeedback.message_id.in_(ids)).all()} if ids else {}
    return [{**message_out(db,message),"saved":message.id in saved,"my_feedback":feedback.get(message.id)} for message in messages]
def thread_member(t,user_id):
    if user_id not in {t.user_a_id,t.user_b_id}: raise HTTPException(403,"Direct thread access denied")
def attachable(db,attachment_id,user_id,group_id=None,thread_id=None):
    if not attachment_id: return None
    a=db.get(Attachment,attachment_id)
    if not a or a.uploaded_by!=user_id or a.group_id!=group_id or a.thread_id!=thread_id: raise HTTPException(422,"Attachment is not valid for this conversation")
    return a


MAX_USER_UPLOAD_BYTES = 100 * 1024 * 1024
MAX_DAILY_AI_REQUESTS = 50
MAX_PROACTIVE_OUTPUT_TOKENS = 256
DANGEROUS_ATTACHMENT_SUFFIXES = {
    ".html", ".htm", ".svg", ".js", ".mjs", ".cjs", ".sh", ".bash", ".zsh",
    ".exe", ".dll", ".dmg", ".pkg", ".app", ".bat", ".cmd", ".ps1", ".jar",
}

def _fit_filename(name: str, max_bytes: int) -> str:
    # Filesystem names cap at 255 *bytes*, not characters: a 219-char
    # ASCII name already overflows once the "<uid>-" prefix is added, and
    # a 240-char CJK name is ~720 bytes. Truncate by bytes, keeping the
    # extension so the file stays openable (round 9 round 4).
    raw = name.encode("utf-8")
    if len(raw) <= max_bytes:
        return name
    stem, dot, ext = name.rpartition(".")
    if not dot:
        stem, ext = name, ""
    ext_bytes = ("." + ext).encode("utf-8") if dot else b""
    keep = max_bytes - len(ext_bytes)
    if keep <= 0:
        return raw[:max_bytes].decode("utf-8", errors="ignore") or "attachment"
    stem_bytes = stem.encode("utf-8")[:keep].decode("utf-8", errors="ignore")
    return stem_bytes + ("." + ext if dot else "")

def _remove_quietly(path: Path) -> None:
    # unlink() on an over-long path raises OSError (not
    # FileNotFoundError), which used to escape the upload cleanup
    # handler and drop the connection with no HTTP response at all
    # (round 9 round 4).
    try: path.unlink(missing_ok=True)
    except OSError: pass

def scan_attachment(path: Path) -> None:
    if not settings.require_attachment_scan:
        return
    try:
        host, port_text = settings.attachment_scanner_address.rsplit(":", 1)
        with socket.create_connection((host, int(port_text)), timeout=10) as scanner, path.open("rb") as source:
            scanner.sendall(b"zINSTREAM\0")
            while chunk := source.read(1024 * 1024):
                scanner.sendall(struct.pack("!I", len(chunk)) + chunk)
            scanner.sendall(struct.pack("!I", 0))
            response=bytearray()
            while len(response)<4096 and not response.endswith(b"\0"):
                chunk=scanner.recv(1024)
                if not chunk: break
                response.extend(chunk)
            result=response.decode("utf-8", "replace")
        if not result.endswith("OK\0"):
            raise HTTPException(422,"Attachment failed malware scanning")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(503,"Attachment scanning is temporarily unavailable") from exc


def enforce_ai_quota(db: Session, user_id: str, group_id: str, cost: int = 1, reserved_tokens: int = 512, input_token_upper_bound: int = 0) -> None:
    # All supported protocols encode text as bytes and cannot produce more
    # input tokens than encoded bytes. This intentionally conservative bound
    # covers CJK/emoji better than the common but unsafe characters/4 guess.
    consume_ai_budget(db,user_id,group_id,max(1,cost),max(32,reserved_tokens+max(0,input_token_upper_bound)),user_request_limit=MAX_DAILY_AI_REQUESTS,room_request_limit=settings.max_daily_ai_requests_per_room,room_token_limit=settings.max_daily_ai_tokens_per_room)

def estimated_room_context_token_upper_bound(db:Session,group_id:str,agent_id:str,requester_id:str,message_limit:int=20)->int:
    agent=db.get(Agent,agent_id)
    texts=[row[0] or "" for row in db.query(Message.content).filter_by(group_id=group_id).order_by(Message.created_at.desc()).limit(message_limit).all()]
    texts.extend(row.content for row in GroupState(db).visible_to_agent(agent_id,group_id,requester_id))
    if agent: texts.extend([agent.name,agent.role_description,agent.system_instructions])
    return 512+sum(len(text.encode("utf-8")) for text in texts)

def active_decision_counts(db:Session,decision:Decision)->tuple[int,int,int]:
    humans=db.query(Membership).filter_by(group_id=decision.group_id,active=True).count()
    active_approvals=(db.query(Approval).join(Membership,(Membership.user_id==Approval.user_id)&(Membership.group_id==decision.group_id)).filter(Approval.decision_id==decision.id,Approval.approved==True,Membership.active==True).count())
    active_votes=(db.query(Approval).join(Membership,(Membership.user_id==Approval.user_id)&(Membership.group_id==decision.group_id)).filter(Approval.decision_id==decision.id,Membership.active==True).count())
    return humans,active_approvals,active_votes

def recompute_room_decisions(db:Session,group_id:str,actor_id:str|None=None)->None:
    for decision in db.query(Decision).filter(Decision.group_id==group_id,Decision.state!="SUPERSEDED").all():
        humans,approvals,votes=active_decision_counts(db,decision)
        approved=(decision.approval_policy=="all_humans" and humans>0 and approvals>=humans) or (decision.approval_policy=="majority" and humans>0 and approvals>humans/2)
        next_state="APPROVED" if approved else ("DISCUSSING" if votes or decision.state in {"APPROVED","DISCUSSING"} else "PROPOSED")
        if next_state!=decision.state:
            decision.state=next_state; decision.version+=1
            db.add(DecisionHistory(decision_id=decision.id,version=decision.version,state=next_state,actor_id=actor_id or "system",detail={"reason":"membership_changed"}))


def proactive_candidate(db: Session, gid: str, requester: str, excluded_ids: set[str], *, agent_messages: bool = False):
    """Return the least-recently-used eligible helper, enforcing durable limits.

    Selection is deliberately conservative: one helper per event, a persisted
    cooldown, and a per-room daily budget recorded in the audit log.  This
    prevents a room with several helpers from multiplying provider spend.
    """
    now = datetime.now(timezone.utc)
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    links = db.query(GroupAgent).filter_by(group_id=gid, active=True, proactive_enabled=True).all()
    candidates = []
    for link in links:
        agent = db.get(Agent, link.agent_id)
        if not agent or agent.id in excluded_ids:
            continue
        if f"{gid}:{agent.id}" in running:
            continue
        if agent_messages and not link.proactive_on_agent_messages:
            continue
        last = link.last_proactive_at
        if last:
            if last.tzinfo is None:
                last = last.replace(tzinfo=timezone.utc)
            cooldown = 300 if link.proactive_cooldown_seconds is None else link.proactive_cooldown_seconds
            if (now - last).total_seconds() < max(30, cooldown):
                continue
        used = db.query(AuditLog).filter(
            AuditLog.action == "ai.proactive.requested",
            AuditLog.resource_type == "GroupAgent",
            AuditLog.resource_id == link.id,
            AuditLog.created_at >= day_start,
        ).count()
        daily_limit = 10 if link.proactive_daily_limit is None else link.proactive_daily_limit
        if used >= max(0, daily_limit):
            continue
        candidates.append((last or datetime.min.replace(tzinfo=timezone.utc), link, agent))
    # Prefer a normal participant for the first human-triggered response when
    # possible, leaving a separately opted-in reviewer available for the one
    # permitted Agent-to-Agent relay.
    candidates.sort(key=lambda item: (item[0], bool(item[1].proactive_on_agent_messages) if not agent_messages else False))
    return candidates[0] if candidates else None


def enforce_user_rate_limit(db: Session, user_id: str, category: str, limit: int, detail: str) -> None:
    with SessionLocal() as limit_db:
        require_limit(limit_db, f"{category}:{user_id}", limit, 60, detail)
        limit_db.commit()


def set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        "cr_session", token, max_age=12 * 60 * 60, httponly=True,
        secure=settings.environment.lower() == "production", samesite="lax",
    )

@app.get("/health")
def health(): return {"status":"ok"}
@app.post("/auth/invitations/inspect")
def inspect_registration_invitation(x:InviteAccept,db:Session=Depends(get_db)):
    invitation=db.query(RegistrationInvite).filter_by(token_hash=hashlib.sha256(x.invite_token.encode()).hexdigest(),used_at=None).first()
    expires=invitation.expires_at.replace(tzinfo=timezone.utc) if invitation and invitation.expires_at.tzinfo is None else (invitation.expires_at if invitation else None)
    if not invitation or expires<datetime.now(timezone.utc): raise HTTPException(404,"Invitation is invalid or expired")
    group=db.query(Group).filter_by(id=invitation.group_id).first()
    if not group: raise HTTPException(404,"Invitation is invalid or expired")
    return {"email":invitation.email,"room_name":group.name,"expires_at":expires}
@app.post("/auth/register")
def register(x:Register,request:Request,response:Response,background_tasks:BackgroundTasks,db:Session=Depends(get_db)):
    if not x.accept_terms: raise HTTPException(422,"You must accept the Terms of Service and Privacy Policy")
    with quota_lock(db,"registration"):
        invite=None
        user_count=db.query(User).count()
        if user_count==0 and settings.environment.lower()=="production":
            if not settings.bootstrap_admin_email or len(settings.bootstrap_admin_token)<32: raise HTTPException(503,"Bootstrap owner is not configured")
            supplied=x.invite_token or ""
            if x.email.casefold()!=settings.bootstrap_admin_email.casefold() or not secrets.compare_digest(supplied,settings.bootstrap_admin_token): raise HTTPException(403,"Registration is unavailable")
        if settings.registration_mode != "open" and user_count>0:
            if settings.registration_mode=="closed" or not x.invite_token: raise HTTPException(403,"Registration requires an invitation")
            invite=db.query(RegistrationInvite).filter_by(token_hash=hashlib.sha256(x.invite_token.encode()).hexdigest(),used_at=None).first()
            expires=invite.expires_at.replace(tzinfo=timezone.utc) if invite and invite.expires_at.tzinfo is None else (invite.expires_at if invite else None)
            if not invite or expires<datetime.now(timezone.utc): raise HTTPException(403,"Invitation is invalid or expired")
            if invite.email.casefold()!=x.email.casefold(): raise HTTPException(403,f"This invitation is reserved for {invite.email}. Use that exact email address.")
        if db.query(User).filter_by(email=x.email.lower()).first(): raise HTTPException(409,"Account already exists; sign in to accept this invitation")
        now=datetime.now(timezone.utc)
        u=User(email=x.email.lower(),display_name=x.display_name,password_hash=hash_password(x.password),email_verified_at=None if settings.email_verification_required else now,terms_accepted_at=now,terms_version="2026-10-27"); db.add(u); db.flush()
        if invite:
            invite.used_at=datetime.now(timezone.utc)
            existing=db.query(Membership).filter_by(group_id=invite.group_id,user_id=u.id).first()
            if not existing: db.add(Membership(group_id=invite.group_id,user_id=u.id))
            recompute_room_decisions(db,invite.group_id,u.id)
        verification_token=issue_account_token(db,u,"verify_email",timedelta(hours=24)) if settings.email_verification_required else None
        security_event(db,request,"auth.registered","success",u.id,u.email,{"verification_required":settings.email_verification_required})
        db.commit()
    if verification_token:
        background_tasks.add_task(deliver_account_email,u.email,"verify_email",verification_token)
        return {"verification_required":True,"email_sent":smtp_configured(),"user":user_out(u)}
    token=token_for(u); set_session_cookie(response, token); return {"access_token":token,"user":user_out(u)}
@app.post("/auth/login")
def login(x:Login,request:Request,response:Response,db:Session=Depends(get_db)):
    u=db.query(User).filter_by(email=x.email.lower()).first()
    # Always run one argon2 verify (dummy hash for unknown emails) so
    # timing does not reveal whether the account exists.
    password_ok=verify_password(x.password,u.password_hash if u else DUMMY_PASSWORD_HASH)
    if not u or not password_ok:
        security_event(db,request,"auth.login","failed",u.id if u else None,str(x.email)); db.commit()
        raise HTTPException(401,"Invalid credentials")
    if settings.email_verification_required and not u.email_verified_at:
        security_event(db,request,"auth.login","unverified",u.id,u.email); db.commit()
        raise HTTPException(403,"Verify your email before signing in")
    security_event(db,request,"auth.login","success",u.id,u.email); db.commit()
    token=token_for(u); set_session_cookie(response, token); return {"access_token":token,"user":user_out(u)}
@app.post("/auth/verification/request")
def request_verification(x:EmailRequest,request:Request,background_tasks:BackgroundTasks,db:Session=Depends(get_db)):
    u=db.query(User).filter_by(email=str(x.email).lower()).first()
    if u and not u.email_verified_at:
        raw=issue_account_token(db,u,"verify_email",timedelta(hours=24)); security_event(db,request,"auth.verification_requested","accepted",u.id,u.email); db.commit()
        background_tasks.add_task(deliver_account_email,u.email,"verify_email",raw)
    return {"ok":True,"message":"If this account needs verification, an email has been sent."}
@app.post("/auth/verification/confirm")
def confirm_verification(x:TokenConfirm,request:Request,db:Session=Depends(get_db)):
    with quota_lock(db,f"account-token:{hashlib.sha256(x.token.encode()).hexdigest()}"):
        row,u=consume_account_token(db,x.token,"verify_email")
        row.used_at=datetime.now(timezone.utc); u.email_verified_at=datetime.now(timezone.utc)
        security_event(db,request,"auth.email_verified","success",u.id,u.email); db.commit()
    return {"ok":True}
@app.post("/auth/password/forgot")
def forgot_password(x:EmailRequest,request:Request,background_tasks:BackgroundTasks,db:Session=Depends(get_db)):
    u=db.query(User).filter_by(email=str(x.email).lower()).first()
    if u:
        raw=issue_account_token(db,u,"reset_password",timedelta(minutes=30)); security_event(db,request,"auth.password_reset_requested","accepted",u.id,u.email); db.commit()
        background_tasks.add_task(deliver_account_email,u.email,"reset_password",raw)
    return {"ok":True,"message":"If an account exists, a reset link has been sent."}
@app.post("/auth/password/reset")
def reset_password(x:PasswordReset,request:Request,db:Session=Depends(get_db)):
    with quota_lock(db,f"account-token:{hashlib.sha256(x.token.encode()).hexdigest()}"):
        row,u=consume_account_token(db,x.token,"reset_password")
        row.used_at=datetime.now(timezone.utc); u.password_hash=hash_password(x.password); u.token_version+=1
        security_event(db,request,"auth.password_reset","success",u.id,u.email); db.commit()
    # The reset token was emailed to this address, so returning it to the
    # token holder lets the reset page prefill the sign-in form after
    # redirecting, instead of leaving the user on the reset page.
    return {"ok":True,"email":u.email}
@app.get("/auth/me")
def me(u:User=Depends(current_user)): return user_out(u)
@app.patch("/auth/me")
def update_me(x:DisplayNamePatch,u:User=Depends(current_user),db:Session=Depends(get_db)):
    name=x.display_name.strip()
    if not name: raise HTTPException(422,"Display name cannot be empty")
    u.display_name=name; audit(db,u.id,"user.display_name_updated",u,{"display_name":name}); db.commit(); return user_out(u)
@app.get("/auth/export")
def export_account(u:User=Depends(current_user),db:Session=Depends(get_db)):
    """Export data owned by the current user without exposing credentials."""
    enforce_user_rate_limit(db,u.id,"account-export",2,"Too many account exports; try again later")
    user_id=u.id
    def stream_export():
        with SessionLocal() as export_db:
            current=export_db.get(User,user_id)
            yield json.dumps({"exported_at":datetime.now(timezone.utc),"user":user_out(current)},default=str)[:-1]
            sections=[
                ("memberships",export_db.query(Membership).filter_by(user_id=user_id),out),
                ("groups",export_db.query(Group).join(Membership,Membership.group_id==Group.id).filter(Membership.user_id==user_id),out),
                ("messages",export_db.query(Message).filter(Message.sender_type=="human",Message.sender_id==user_id),out),
                ("direct_messages",export_db.query(DirectMessage).join(DirectThread,DirectThread.id==DirectMessage.thread_id).filter((DirectThread.user_a_id==user_id)|(DirectThread.user_b_id==user_id)),out),
                ("memories",export_db.query(Memory).filter(Memory.owner_id==user_id),out),
                ("decisions",export_db.query(Decision).filter(Decision.creator_id==user_id),out),
                ("actions",export_db.query(ActionItem).filter(ActionItem.created_by==user_id),out),
                ("events",export_db.query(FamilyEvent).filter(FamilyEvent.created_by==user_id),out),
                ("polls",export_db.query(Poll).filter(Poll.creator_id==user_id),out),
                ("poll_votes",export_db.query(PollVote).filter(PollVote.user_id==user_id),out),
                ("agents",export_db.query(Agent).filter(Agent.owner_id==user_id),agent_out),
                ("attachments",export_db.query(Attachment).filter(Attachment.uploaded_by==user_id),attachment_out),
            ]
            for name,query,serializer in sections:
                yield f',"{name}":['
                first=True
                for row in query.yield_per(200):
                    if not first: yield ","
                    first=False
                    yield json.dumps(jsonable_encoder(serializer(row)),ensure_ascii=False,separators=(",",":"))
                yield "]"
            yield "}"
    return StreamingResponse(stream_export(),media_type="application/json",headers={"Content-Disposition":"attachment; filename=hearthroom-export.json","Cache-Control":"no-store"})
@app.post("/auth/logout-all")
async def logout_all(response:Response,u:User=Depends(current_user),db:Session=Depends(get_db)):
    u.token_version+=1; audit(db,u.id,"sessions.revoked",u); db.commit(); cancel_generations_for_user(u.id); await hub.disconnect_user_everywhere(u.id); response.delete_cookie("cr_session"); return {"ok":True}
@app.delete("/auth/account")
async def delete_account(x:DeleteAccount,response:Response,u:User=Depends(current_user),db:Session=Depends(get_db)):
    if not verify_password(x.password,u.password_hash): raise HTTPException(403,"Password confirmation failed")
    owned_agents=[a.id for a in db.query(Agent).filter_by(owner_id=u.id).all()]
    cancel_generations_for_agents(set(owned_agents))
    chatgpt_connection=db.query(ChatGPTConnection).filter_by(user_id=u.id).first()
    chatgpt_revocation_confirmed=None
    if chatgpt_connection:
        try:
            await revoke_connection(chatgpt_connection); chatgpt_revocation_confirmed=True
        except ChatGPTOAuthError:
            chatgpt_revocation_confirmed=False  # Local deletion must not be blocked by an unavailable revocation service.
    deleted=f"deleted-{u.id}"
    affected_group_ids=[row.group_id for row in db.query(Membership).filter_by(user_id=u.id,active=True).all()]
    # Preserve shared rooms without leaving a broken foreign key after the
    # original account is removed. This placeholder has no usable credentials.
    db.add(User(id=deleted,email=f"{deleted}@invalid.local",display_name="Deleted user",password_hash=hash_password(os.urandom(32).hex())))
    direct_threads=[t.id for t in db.query(DirectThread).filter((DirectThread.user_a_id==u.id)|(DirectThread.user_b_id==u.id)).all()]
    attachment_rows=db.query(Attachment).filter(Attachment.uploaded_by==u.id).all()
    for attachment in attachment_rows:
        (Path(settings.uploads_dir)/attachment.stored_name).unlink(missing_ok=True)
        db.query(Message).filter(Message.attachment_id==attachment.id).update({Message.attachment_id:None},synchronize_session=False)
        db.query(DirectMessage).filter(DirectMessage.attachment_id==attachment.id).update({DirectMessage.attachment_id:None},synchronize_session=False)
        db.delete(attachment)
    # Remove only the departing person's direct messages. Preserve the other
    # participant's copy of the conversation and replace the departed identity
    # with the inert placeholder so foreign keys and conversation history stay
    # valid without retaining account credentials or profile data.
    db.query(DirectMessage).filter(DirectMessage.sender_id==u.id).delete(synchronize_session=False)
    if direct_threads:
        db.query(DirectThread).filter(DirectThread.id.in_(direct_threads),DirectThread.user_a_id==u.id).update({DirectThread.user_a_id:deleted},synchronize_session=False)
        db.query(DirectThread).filter(DirectThread.id.in_(direct_threads),DirectThread.user_b_id==u.id).update({DirectThread.user_b_id:deleted},synchronize_session=False)
    db.query(Message).filter((Message.sender_type=="human")&(Message.sender_id==u.id)).delete(synchronize_session=False)
    db.query(Message).filter((Message.sender_type=="agent")&Message.sender_id.in_(owned_agents)).delete(synchronize_session=False) if owned_agents else None
    db.query(GroupAgent).filter(GroupAgent.agent_id.in_(owned_agents)).delete(synchronize_session=False) if owned_agents else None
    db.query(Memory).filter((Memory.owner_id==u.id)|Memory.agent_id.in_(owned_agents)).delete(synchronize_session=False) if owned_agents else db.query(Memory).filter(Memory.owner_id==u.id).delete(synchronize_session=False)
    db.query(Approval).filter_by(user_id=u.id).delete(synchronize_session=False)
    db.query(PollVote).filter_by(user_id=u.id).delete(synchronize_session=False)
    db.query(SavedMessage).filter_by(user_id=u.id).delete(synchronize_session=False)
    db.query(MessageRead).filter_by(user_id=u.id).delete(synchronize_session=False)
    db.query(MessageEditHistory).filter_by(editor_id=u.id).delete(synchronize_session=False)
    db.query(Reaction).filter_by(user_id=u.id).delete(synchronize_session=False)
    db.query(AgentFeedback).filter_by(user_id=u.id).delete(synchronize_session=False)
    db.query(ShareLink).filter_by(created_by=u.id).delete(synchronize_session=False)
    db.query(Notification).filter_by(user_id=u.id).delete(synchronize_session=False)
    db.query(NotificationPreference).filter_by(user_id=u.id).delete(synchronize_session=False)
    db.query(GroupReadState).filter_by(user_id=u.id).delete(synchronize_session=False)
    db.query(RegistrationInvite).filter((RegistrationInvite.created_by==u.id)|(RegistrationInvite.email==u.email)).delete(synchronize_session=False)
    db.query(AccountToken).filter_by(user_id=u.id).delete(synchronize_session=False)
    owned_groups=[membership.group_id for membership in db.query(Membership).filter_by(user_id=u.id,role="owner",active=True).all()]
    for group_id in owned_groups:
        successor=db.query(Membership).filter(Membership.group_id==group_id,Membership.user_id!=u.id,Membership.active==True).first()
        if successor:
            successor.role="owner"
            # The room's owner_id comes from Group.created_by: hand that to
            # the successor too, or the room keeps showing the inert
            # "Deleted user" placeholder as its owner (the blanket
            # created_by rewrite below only touches rows still pointing
            # at the departing user, so this survives it).
            successor_group=db.get(Group,group_id)
            if successor_group: successor_group.created_by=successor.user_id
        else:
            group=db.get(Group,group_id)
            if group:
                for attachment in db.query(Attachment).filter_by(group_id=group_id).all():
                    (Path(settings.uploads_dir)/attachment.stored_name).unlink(missing_ok=True)
                db.delete(group)
    db.query(Membership).filter_by(user_id=u.id).delete(synchronize_session=False)
    for group_id in affected_group_ids: recompute_room_decisions(db,group_id,u.id)
    db.query(ActionItem).filter(ActionItem.owner_id==u.id).update({ActionItem.owner_id:None},synchronize_session=False)
    db.query(ActionItem).filter(ActionItem.created_by==u.id).update({ActionItem.created_by:deleted},synchronize_session=False)
    db.query(FamilyEvent).filter(FamilyEvent.created_by==u.id).update({FamilyEvent.created_by:deleted},synchronize_session=False)
    db.query(Decision).filter(Decision.creator_id==u.id).update({Decision.creator_id:deleted},synchronize_session=False)
    db.query(Poll).filter(Poll.creator_id==u.id).update({Poll.creator_id:deleted},synchronize_session=False)
    db.query(Group).filter(Group.created_by==u.id).update({Group.created_by:deleted},synchronize_session=False)
    db.query(AuditLog).filter_by(actor_id=u.id).delete(synchronize_session=False)
    if owned_agents: db.query(Agent).filter(Agent.id.in_(owned_agents)).delete(synchronize_session=False)
    departing_user_id=u.id
    db.delete(u); db.commit(); cancel_generations_for_user(departing_user_id); await hub.disconnect_user_everywhere(departing_user_id); response.delete_cookie("cr_session")
    return {"ok":True,"message":"Account and owned personal data deleted","chatgpt_revocation_confirmed":chatgpt_revocation_confirmed}

@app.get("/admin/summary")
def admin_summary(admin:User=Depends(require_admin),db:Session=Depends(get_db)):
    since=datetime.now(timezone.utc)-timedelta(hours=24)
    return {
        "users":db.query(User).filter(~User.email.like("deleted-%@invalid.local")).count(),
        "rooms":db.query(Group).count(),
        "messages":db.query(Message).count()+db.query(DirectMessage).count(),
        "agent_requests_today":db.query(func.coalesce(func.sum(AIUsageBucket.requests),0)).filter(AIUsageBucket.day==datetime.now(timezone.utc).date().isoformat()).scalar(),
        "failed_logins_24h":db.query(SecurityEvent).filter(SecurityEvent.event_type=="auth.login",SecurityEvent.outcome=="failed",SecurityEvent.created_at>=since).count(),
        "rate_limits_24h":db.query(SecurityEvent).filter(SecurityEvent.event_type=="auth.rate_limited",SecurityEvent.created_at>=since).count(),
        "email_delivery_configured":smtp_configured(),
        "email_verification_required":settings.email_verification_required,
    }
@app.get("/admin/users")
def admin_users(limit:int=50,admin:User=Depends(require_admin),db:Session=Depends(get_db)):
    rows=db.query(User).filter(~User.email.like("deleted-%@invalid.local")).order_by(User.created_at.desc()).limit(min(max(limit,1),100)).all()
    return [{**user_out(row),"rooms":db.query(Membership).filter_by(user_id=row.id,active=True).count(),"terms_version":row.terms_version} for row in rows]
@app.get("/admin/rooms")
def admin_rooms(limit:int=50,admin:User=Depends(require_admin),db:Session=Depends(get_db)):
    rows=db.query(Group).order_by(Group.created_at.desc()).limit(min(max(limit,1),100)).all()
    return [{"id":row.id,"name":row.name,"created_at":_utc(row.created_at),"retention_days":row.retention_days,"members":db.query(Membership).filter_by(group_id=row.id,active=True).count(),"messages":db.query(Message).filter_by(group_id=row.id).count(),"agents":db.query(GroupAgent).filter_by(group_id=row.id,active=True).count()} for row in rows]
@app.get("/admin/agent-usage")
def admin_agent_usage(limit:int=100,admin:User=Depends(require_admin),db:Session=Depends(get_db)):
    rows=db.query(AIUsageBucket).order_by(AIUsageBucket.updated_at.desc()).limit(min(max(limit,1),200)).all()
    return [{"scope":row.scope_key,"day":row.day,"requests":row.requests,"reserved_tokens":row.reserved_tokens,"updated_at":_utc(row.updated_at)} for row in rows]
@app.get("/admin/security-events")
def admin_security_events(limit:int=100,admin:User=Depends(require_admin),db:Session=Depends(get_db)):
    rows=db.query(SecurityEvent).order_by(SecurityEvent.created_at.desc()).limit(min(max(limit,1),200)).all()
    return [{"id":row.id,"event_type":row.event_type,"outcome":row.outcome,"actor_id":row.actor_id,"subject":row.subject_hash[:12] if row.subject_hash else None,"client":row.client_hash[:12],"detail":row.detail,"created_at":_utc(row.created_at)} for row in rows]

@app.get("/groups")
def groups(u:User=Depends(current_user),db:Session=Depends(get_db)):
    result=[]
    memberships=db.query(Membership).filter_by(user_id=u.id,active=True).all()
    for membership in memberships:
        group=db.get(Group,membership.group_id)
        if not group: continue
        read=db.query(GroupReadState).filter_by(group_id=group.id,user_id=u.id).first()
        unread=db.query(Message).filter(Message.group_id==group.id,Message.sender_id!=u.id).filter(Message.created_at > read.last_read_at if read else True).count()
        # Room-list preview (round 1053, UX batch item 3): the latest
        # message of the room — snippet + sender name + time — so the
        # list can render one preview line per room. One indexed query
        # per room (group_id is indexed), same N+1 shape as the unread
        # count above and as the DM threads' last_message; no full
        # message_out (that would pull reactions / reply / forward
        # chains per room). Rooms with no messages get None and the
        # frontend renders no preview row.
        last=db.query(Message).filter_by(group_id=group.id).order_by(Message.created_at.desc()).first()
        last_message=None
        if last:
            if last.sender_type=="agent":
                agent=db.get(Agent,last.sender_id)
                sender_name=agent.name if agent else None
            else:
                sender=db.get(User,last.sender_id)
                sender_name=sender.display_name if sender else None
            snippet=(last.content or "").strip()
            if not snippet and last.attachment_id:
                a=db.get(Attachment,last.attachment_id)
                snippet=f"📎 {a.original_name}" if a else "📎 attachment"
            last_message={"id":last.id,"content":snippet[:240],"sender_type":last.sender_type,"sender_name":sender_name,"created_at":_utc(last.created_at)}
        item=out(group); item["unread_count"]=unread; item["last_message"]=last_message; result.append(item)
    return result
@app.post("/groups",status_code=201)
def create_group(x:GroupIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    enforce_user_rate_limit(db,u.id,"group-create",10,"Too many rooms created; try again later")
    name=x.name.strip()
    if not name: raise HTTPException(422,"Room name cannot be empty")
    if db.query(Group).join(Membership,Membership.group_id==Group.id).filter(Membership.user_id==u.id,Membership.active==True).count()>=50: raise HTTPException(422,"Room limit reached")
    g=Group(name=name,created_by=u.id); db.add(g); db.flush(); db.add(Membership(group_id=g.id,user_id=u.id,role="owner")); audit(db,u.id,"group.created",g); db.commit(); return out(g)
@app.patch("/groups/{gid}/name")
def update_group_name(gid:str,x:GroupNamePatch,u:User=Depends(current_user),db:Session=Depends(get_db)):
    membership=require_member(db,u.id,gid)
    if membership.role!="owner": raise HTTPException(403,"Owner role required")
    group=db.get(Group,gid); name=x.name.strip()
    if not name: raise HTTPException(422,"Room name cannot be empty")
    group.name=name; audit(db,u.id,"group.renamed",group,{"name":name}); db.commit(); return out(group)
@app.patch("/groups/{gid}/retention")
def update_group_retention(gid:str,x:GroupRetentionPatch,u:User=Depends(current_user),db:Session=Depends(get_db)):
    membership=require_member(db,u.id,gid)
    if membership.role!="owner": raise HTTPException(403,"Owner role required")
    group=db.get(Group,gid); group.retention_days=x.retention_days; audit(db,u.id,"group.retention_updated",group,{"retention_days":x.retention_days}); db.commit(); return out(group)
@app.post("/groups/{gid}/transfer")
def transfer_group(gid:str,x:GroupTransferIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    # Round 10 round 20: there was no way to hand a room to another
    # member — the role endpoint refuses "owner" by schema, and the
    # owner role cannot be changed once set. Ownership is dual-tracked
    # (Group.created_by + Membership.role), so a transfer must move
    # both, exactly like the account-deletion successor handoff does:
    # the new owner gets role "owner" + created_by, the old owner drops
    # to "member".
    owner=require_member(db,u.id,gid)
    if owner.role!="owner": raise HTTPException(403,"Owner role required")
    target=require_member(db,x.user_id,gid)
    if target.user_id==u.id: raise HTTPException(422,"You are already the owner")
    group=db.get(Group,gid); target.role="owner"; owner.role="member"; group.created_by=target.user_id
    audit(db,u.id,"group.transferred",group,{"to":target.user_id}); db.commit(); return {"owner_id":target.user_id}
@app.patch("/groups/{gid}/agent-permissions")
def update_group_agent_permissions(gid:str,x:GroupAgentPermissionPatch,u:User=Depends(current_user),db:Session=Depends(get_db)):
    membership=require_member(db,u.id,gid)
    if membership.role!="owner": raise HTTPException(403,"Owner role required")
    group=db.get(Group,gid); group.members_can_add_agents=x.members_can_add_agents
    audit(db,u.id,"group.agent_permissions_updated",group,{"members_can_add_agents":x.members_can_add_agents}); db.commit(); return out(group)
@app.delete("/groups/{gid}")
async def delete_group(gid:str,u:User=Depends(current_user),db:Session=Depends(get_db)):
    membership=require_member(db,u.id,gid)
    if membership.role!="owner": raise HTTPException(403,"Owner role required")
    group=db.get(Group,gid)
    for attachment in db.query(Attachment).filter_by(group_id=gid).all():
        (Path(settings.uploads_dir)/attachment.stored_name).unlink(missing_ok=True)
    decision_ids=[row.id for row in db.query(Decision).filter_by(group_id=gid).all()]
    poll_ids=[row.id for row in db.query(Poll).filter_by(group_id=gid).all()]
    if decision_ids:
        db.query(Approval).filter(Approval.decision_id.in_(decision_ids)).delete(synchronize_session=False)
        db.query(DecisionHistory).filter(DecisionHistory.decision_id.in_(decision_ids)).delete(synchronize_session=False)
    if poll_ids:
        option_ids=[row.id for row in db.query(PollOption).filter(PollOption.poll_id.in_(poll_ids)).all()]
        if option_ids: db.query(PollVote).filter(PollVote.option_id.in_(option_ids)).delete(synchronize_session=False)
        db.query(PollOption).filter(PollOption.poll_id.in_(poll_ids)).delete(synchronize_session=False)
        db.query(Poll).filter(Poll.id.in_(poll_ids)).delete(synchronize_session=False)
    db.query(ActionItem).filter_by(group_id=gid).delete(synchronize_session=False)
    db.query(Decision).filter_by(group_id=gid).delete(synchronize_session=False)
    db.query(Memory).filter_by(group_id=gid).delete(synchronize_session=False)
    db.query(RegistrationInvite).filter_by(group_id=gid).delete(synchronize_session=False)
    db.delete(group); db.commit(); cancel_generations_for_group(gid)
    for ws,_ in list(hub.clients.get(gid,set())):
        try: await ws.close(code=1008,reason="Room deleted")
        except Exception: pass
    hub.clients.pop(gid,None)
    return {"ok":True}
@app.post("/groups/{gid}/members")
def invite(gid:str,x:InviteIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    m=require_member(db,u.id,gid)
    if m.role!="owner": raise HTTPException(403,"Owner role required")
    enforce_user_rate_limit(db,u.id,"invite",20,"Too many invitations; try again later")
    # Inviting someone who is already an active member used to mint a
    # useless pending invite with no hint at all (round 9 round 5).
    # An inactive (left/removed) member is still re-invitable: accept
    # re-activates their membership.
    existing_user=db.query(User).filter_by(email=x.email.lower()).first()
    if existing_user and db.query(Membership).filter_by(group_id=gid,user_id=existing_user.id,active=True).first():
        return {"ok":True,"already_member":True}
    token=secrets.token_urlsafe(32)
    row=RegistrationInvite(token_hash=hashlib.sha256(token.encode()).hexdigest(),email=x.email.lower(),group_id=gid,created_by=u.id,expires_at=datetime.now(timezone.utc)+timedelta(days=7))
    db.add(row); db.commit()
    return {"ok":True,"pending":True,"invite_token":token,"expires_at":_utc(row.expires_at)}
@app.post("/groups/invites/accept")
def accept_invite(x:InviteAccept,u:User=Depends(current_user),db:Session=Depends(get_db)):
    with quota_lock(db,"registration"):
        invitation=db.query(RegistrationInvite).filter_by(token_hash=hashlib.sha256(x.invite_token.encode()).hexdigest(),used_at=None).first()
        expires=invitation.expires_at.replace(tzinfo=timezone.utc) if invitation and invitation.expires_at.tzinfo is None else (invitation.expires_at if invitation else None)
        if not invitation or invitation.email.casefold()!=u.email.casefold() or expires<datetime.now(timezone.utc): raise HTTPException(403,"Invitation is invalid or expired")
        membership=db.query(Membership).filter_by(group_id=invitation.group_id,user_id=u.id).first()
        if membership: membership.active=True
        else: db.add(Membership(group_id=invitation.group_id,user_id=u.id))
        recompute_room_decisions(db,invitation.group_id,u.id)
        invitation.used_at=datetime.now(timezone.utc); db.commit()
        return {"ok":True,"group_id":invitation.group_id}
@app.get("/groups/{gid}/invites")
def list_invites(gid:str,u:User=Depends(current_user),db:Session=Depends(get_db)):
    membership=require_member(db,u.id,gid)
    if membership.role!="owner": raise HTTPException(403,"Owner role required")
    return [{"id":row.id,"email":row.email,"expires_at":_utc(row.expires_at),"used_at":_utc(row.used_at)} for row in db.query(RegistrationInvite).filter_by(group_id=gid).order_by(RegistrationInvite.created_at.desc()).all()]
@app.delete("/groups/{gid}/invites/{invite_id}")
def revoke_invite(gid:str,invite_id:str,u:User=Depends(current_user),db:Session=Depends(get_db)):
    membership=require_member(db,u.id,gid)
    if membership.role!="owner": raise HTTPException(403,"Owner role required")
    invitation=db.query(RegistrationInvite).filter_by(id=invite_id,group_id=gid).first()
    if not invitation: raise HTTPException(404,"Invitation not found")
    db.delete(invitation); audit(db,u.id,"invitation.revoked",invitation); db.commit(); return {"ok":True}
@app.delete("/groups/{gid}/members/{user_id}")
async def remove_member(gid,user_id,u:User=Depends(current_user),db:Session=Depends(get_db)):
    m=require_member(db,u.id,gid)
    # Owners can remove any non-owner member; a member can also remove
    # themselves (leave the room) — previously the UI had no leave path at
    # all because this endpoint required the owner role for everyone.
    # The room owner can never be removed, including by themselves: they
    # delete the room instead.
    if m.role!="owner" and user_id!=u.id: raise HTTPException(403,"Owner role required")
    target=require_member(db,user_id,gid)
    if target.role=="owner": raise HTTPException(422,"The room owner cannot be removed")
    target.active=False; recompute_room_decisions(db,gid,u.id)
    # F-27: a bearer share link issued by this member must stop working when
    # they lose room access (removed or left via this endpoint). Only links
    # for messages in this room are revoked.
    db.query(ShareLink).filter(ShareLink.created_by==user_id, ShareLink.message_id.in_(db.query(Message.id).filter(Message.group_id==gid))).update({ShareLink.revoked: True}, synchronize_session=False)
    audit(db,u.id,"member.removed",target); db.commit(); cancel_generations_for_user(user_id,gid)
    await hub.disconnect_user(gid,user_id)
    return {"ok":True}
@app.get("/groups/{gid}/context")
def context(gid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    membership = require_member(db,u.id,gid)
    group = db.get(Group, gid)
    members=db.query(User).join(Membership,Membership.user_id==User.id).filter(Membership.group_id==gid,Membership.active==True).all()
    agents=db.query(Agent).join(GroupAgent,GroupAgent.agent_id==Agent.id).filter(GroupAgent.group_id==gid,GroupAgent.active==True).all()
    decisions=[]
    for decision in db.query(Decision).filter_by(group_id=gid).order_by(Decision.created_at.desc()).all():
        item=out(decision)
        _,item["confirmed_count"],_=active_decision_counts(db,decision)
        item["people_count"]=len(members)
        # Who voted no, by display name: the Plans tab shows this next to
        # the confirmed count, so a dissenting member is visible instead
        # of silently outvoted.
        item["objected_by"]=[row[0] for row in db.query(User.display_name).join(Approval,Approval.user_id==User.id).join(Membership,(Membership.user_id==Approval.user_id)&(Membership.group_id==gid)).filter(Approval.decision_id==decision.id,Approval.approved==False,Membership.active==True).all()]
        decisions.append(item)
    agent_payload=[]
    for agent in agents:
        link=db.query(GroupAgent).filter_by(group_id=gid,agent_id=agent.id,active=True).first()
        item=agent_room_out(agent,u.id)
        if link:
            item.update({"can_read_group_memory":link.can_read_group_memory,"proactive_enabled":bool(link.proactive_enabled),"proactive_on_agent_messages":bool(link.proactive_on_agent_messages),"proactive_cooldown_seconds":300 if link.proactive_cooldown_seconds is None else link.proactive_cooldown_seconds,"proactive_daily_limit":10 if link.proactive_daily_limit is None else link.proactive_daily_limit})
        agent_payload.append(item)
    pref=db.query(NotificationPreference).filter_by(group_id=gid,user_id=u.id).first()
    if not pref: pref=NotificationPreference(group_id=gid,user_id=u.id); db.add(pref); db.commit()
    # In-progress generations live only in the server-side `running`
    # tasks (keyed "{gid}:{aid}"): a member who missed the
    # fire-and-forget agent.started broadcast — reconnect, or joining
    # mid-run — never sees a Thinking card, because the 2s poll
    # fetches no run state (round 999 root cause, 1056). Expose the
    # live runs here so the poll can rebuild the card (1057).
    # Membership is already required above. running.copy() snapshots
    # the dict: this is a sync endpoint in a threadpool while the
    # event loop mutates `running`.
    room_agent_ids={a.id for a in agents}
    active_runs=[{"agent_id": key.rsplit(":",1)[-1]} for key in running.copy() if key.startswith(f"{gid}:") and key.rsplit(":",1)[-1] in room_agent_ids]
    return {"owner_id":group.created_by,"my_role":membership.role,"retention_days":group.retention_days,"members_can_add_agents":bool(group.members_can_add_agents),"members":[{"id":x.id,"display_name":x.display_name,"role":next((m.role for m in db.query(Membership).filter_by(group_id=gid,user_id=x.id,active=True).all()),"member")} for x in members],"agents":agent_payload,"memories":[out(x) for x in GroupState(db).visible_to_human(u.id,gid)],"decisions":decisions,"actions":[out(x) for x in db.query(ActionItem).filter_by(group_id=gid).all()],"polls":[poll_out(db,poll,u.id) for poll in db.query(Poll).filter_by(group_id=gid).order_by(Poll.created_at.desc()).all()],"events":[out(x) for x in db.query(FamilyEvent).filter_by(group_id=gid).order_by(FamilyEvent.starts_at).all()],"notifications":out(pref),"active_runs":active_runs}

@app.post("/groups/{gid}/read")
def mark_group_read(gid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    state=db.query(GroupReadState).filter_by(group_id=gid,user_id=u.id).first()
    if state: state.last_read_at=datetime.now(timezone.utc)
    else: db.add(GroupReadState(group_id=gid,user_id=u.id,last_read_at=datetime.now(timezone.utc)))
    try: db.commit()
    except IntegrityError:
        # Two concurrent first-time marks can both see "missing" and
        # race the INSERT (round 57): the loser re-reads the winner's
        # row and updates it instead of 500ing.
        db.rollback()
        state=db.query(GroupReadState).filter_by(group_id=gid,user_id=u.id).first()
        if not state: raise
        state.last_read_at=datetime.now(timezone.utc); db.commit()
    return {"ok":True}
@app.get("/groups/{gid}/read-state")
def group_read_state(gid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    state=db.query(GroupReadState).filter_by(group_id=gid,user_id=u.id).first()
    return {"last_read_at": _utc(state.last_read_at).isoformat() if state and state.last_read_at else None}
@app.patch("/groups/{gid}/members/{user_id}/role")
def update_member_role(gid,user_id,x:RolePatch,u:User=Depends(current_user),db:Session=Depends(get_db)):
    owner=require_member(db,u.id,gid)
    if owner.role!="owner": raise HTTPException(403,"Owner role required")
    target=require_member(db,user_id,gid)
    if target.role=="owner": raise HTTPException(422,"The owner role cannot be changed")
    target.role=x.role; db.commit(); return {"user_id":user_id,"role":target.role}
@app.post("/groups/{gid}/messages/read")
def mark_messages_read(gid,x:MessageReadIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); ids=set(x.message_ids)
    messages=db.query(Message).filter(Message.group_id==gid,Message.id.in_(ids)).all()
    if len(messages)!=len(ids): raise HTTPException(422,"Every message must belong to this group")
    existing={row.message_id for row in db.query(MessageRead).filter(MessageRead.user_id==u.id,MessageRead.message_id.in_(ids)).all()}
    for message in messages:
        if message.sender_id!=u.id and message.id not in existing: db.add(MessageRead(message_id=message.id,user_id=u.id))
    try: db.commit()
    except IntegrityError:
        # Same concurrent-first-mark race as /read (round 57): the
        # loser re-checks and adds only what is still missing.
        db.rollback()
        existing={row.message_id for row in db.query(MessageRead).filter(MessageRead.user_id==u.id,MessageRead.message_id.in_(ids)).all()}
        for message in messages:
            if message.sender_id!=u.id and message.id not in existing: db.add(MessageRead(message_id=message.id,user_id=u.id))
        db.commit()
    return {"ok":True,"count":len(messages)}
@app.get("/groups/{gid}/read-receipts")
def read_receipts(gid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); rows=db.query(MessageRead.message_id).join(Message,Message.id==MessageRead.message_id).filter(Message.group_id==gid,MessageRead.user_id!=u.id).distinct().all(); return {"message_ids":[row[0] for row in rows]}

@app.get("/notifications")
def list_notifications(u:User=Depends(current_user),db:Session=Depends(get_db)):
    rows=db.query(Notification).filter_by(user_id=u.id).order_by(Notification.created_at.desc()).limit(50).all()
    return {"items":[notification_out(x) for x in rows],"unread_count":sum(x.read_at is None for x in rows)}
@app.post("/notifications/{nid}/read")
def mark_notification_read(nid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    item=db.query(Notification).filter_by(id=nid,user_id=u.id).first()
    if not item: raise HTTPException(404,"Notification not found")
    item.read_at=datetime.now(timezone.utc); db.commit(); return notification_out(item)
@app.post("/notifications/read-all")
def mark_notifications_read(u:User=Depends(current_user),db:Session=Depends(get_db)):
    db.query(Notification).filter_by(user_id=u.id,read_at=None).update({Notification.read_at:datetime.now(timezone.utc)},synchronize_session=False); db.commit(); return {"ok":True}

@app.post("/attachments",status_code=201)
async def upload_attachment(file:UploadFile=File(...),group_id:str|None=Form(None),thread_id:str|None=Form(None),u:User=Depends(current_user),db:Session=Depends(get_db)):
    enforce_user_rate_limit(db,u.id, "upload", 20, "Too many uploads; please try again later")
    if bool(group_id)==bool(thread_id): raise HTTPException(422,"Choose a group or direct thread")
    if group_id: require_member(db,u.id,group_id)
    else:
        thread=db.get(DirectThread,thread_id)
        if not thread: raise HTTPException(404,"Direct thread not found")
        thread_member(thread,u.id)
    content_type=file.content_type or "application/octet-stream"
    original=os.path.basename(file.filename or "attachment")
    suffix=Path(original).suffix.lower()
    if suffix in DANGEROUS_ATTACHMENT_SUFFIXES or content_type in {"text/html","application/javascript","application/x-sh","application/x-msdownload","image/svg+xml"}:
        raise HTTPException(415,"This file type is not allowed")
    stored_prefix=f"{uid()}-"
    # The stored name is "<uid>-<original>" on disk, so the original
    # must fit in 255 bytes minus the prefix (37 bytes): the old [:240]
    # character cut let a 219-char name overflow ext4 and crash the
    # upload with no HTTP response (round 9 round 4).
    original=_fit_filename(original, 255 - len(stored_prefix.encode()))
    stored=f"{stored_prefix}{original}"
    root=Path(settings.uploads_dir); root.mkdir(parents=True,exist_ok=True); destination=root/stored
    size=0
    try:
        with destination.open("xb") as handle:
            while chunk:=await file.read(1024*1024):
                size+=len(chunk)
                if size>settings.max_upload_bytes:
                    raise HTTPException(413,"Attachment is too large")
                handle.write(chunk)
        scan_attachment(destination)
    except Exception:
        _remove_quietly(destination); raise
    try:
        with quota_lock(db,f"upload-storage:{u.id}"):
            existing_bytes = db.query(func.coalesce(func.sum(Attachment.size), 0)).filter(Attachment.uploaded_by == u.id).scalar() or 0
            if existing_bytes + size > MAX_USER_UPLOAD_BYTES:
                raise HTTPException(413, "Your attachment storage quota is full")
            a=Attachment(original_name=original,stored_name=stored,content_type=content_type,size=size,uploaded_by=u.id,group_id=group_id,thread_id=thread_id)
            db.add(a); db.commit()
    except Exception:
        _remove_quietly(destination); raise
    return attachment_out(a)

@app.api_route("/attachments/{aid}", methods=["GET", "HEAD"])
def download_attachment(aid:str,u:User=Depends(current_user),db:Session=Depends(get_db)):
    # HEAD is the frontend's pre-check before triggering the real
    # download as a plain anchor GET (the blob-URL path drops
    # non-ASCII file names); without an explicit HEAD the route 405s
    # (round 9 round 4).
    a=db.get(Attachment,aid)
    if not a: raise HTTPException(404,"Attachment not found")
    if a.group_id: require_member(db,u.id,a.group_id)
    elif a.thread_id:
        thread=db.get(DirectThread,a.thread_id)
        if not thread: raise HTTPException(404,"Attachment not found")
        thread_member(thread,u.id)
    path=Path(settings.uploads_dir)/a.stored_name
    if not path.is_file(): raise HTTPException(404,"Attachment file not found")
    # Starlette latin-1-encodes the Content-Disposition header, so a
    # non-ASCII name (e.g. Chinese) used to raise UnicodeEncodeError and
    # drop the connection with no download and no error (round 9 round
    # 4). Send an ASCII fallback plus the RFC 5987 UTF-8 form.
    safe_name = re.sub(r'[\r\n"]', "_", a.original_name)
    ascii_name = re.sub(r"[^\x20-\x7e]", "_", safe_name) or "download"
    disposition = f'attachment; filename="{ascii_name}"; filename*=UTF-8\'\'{quote(a.original_name)}'
    return FileResponse(
        path,
        media_type="application/octet-stream",
        headers={"Content-Disposition": disposition, "X-Content-Type-Options": "nosniff"},
    )

@app.get("/direct-threads")
def direct_threads(u:User=Depends(current_user),db:Session=Depends(get_db)):
    threads=db.query(DirectThread).filter((DirectThread.user_a_id==u.id)|(DirectThread.user_b_id==u.id)).order_by(DirectThread.created_at.desc()).all()
    result=[]
    for thread in threads:
        other_id=thread.user_b_id if thread.user_a_id==u.id else thread.user_a_id
        other=db.get(User,other_id); last=db.query(DirectMessage).filter_by(thread_id=thread.id).order_by(DirectMessage.created_at.desc()).first()
        result.append({"id":thread.id,"other_user":{"id":other.id,"display_name":other.display_name},"last_message":message_out(db,last) if last else None})
    return result

@app.post("/direct-threads",status_code=201)
def create_direct_thread(x:DirectThreadIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    enforce_user_rate_limit(db,u.id,"direct-thread",20,"Too many private conversations; try again later")
    if x.user_id==u.id: raise HTTPException(422,"Cannot message yourself")
    target=db.get(User,x.user_id)
    if not target: raise HTTPException(404,"User not found")
    existing=db.query(DirectThread).filter(((DirectThread.user_a_id==u.id)&(DirectThread.user_b_id==target.id))|((DirectThread.user_a_id==target.id)&(DirectThread.user_b_id==u.id))).first()
    if existing: return {"id":existing.id,"other_user":{"id":target.id,"display_name":target.display_name}}
    # Store the pair in a canonical order so the unique pair constraint
    # makes concurrent creates collapse onto one thread.
    a_id,b_id=(u.id,target.id) if u.id<target.id else (target.id,u.id)
    thread=DirectThread(user_a_id=a_id,user_b_id=b_id); db.add(thread)
    try: db.commit()
    except IntegrityError:
        # Lost a create race: another request committed the same pair
        # first (round 225: the DM dialog's find-or-create effect can
        # fire twice, e.g. when the token settles after login, and the
        # two overlapping POSTs both passed the check above). Return
        # the thread it created instead of a duplicate.
        db.rollback()
        existing=db.query(DirectThread).filter(((DirectThread.user_a_id==u.id)&(DirectThread.user_b_id==target.id))|((DirectThread.user_a_id==target.id)&(DirectThread.user_b_id==u.id))).first()
        if not existing: raise
        return {"id":existing.id,"other_user":{"id":target.id,"display_name":target.display_name}}
    return {"id":thread.id,"other_user":{"id":target.id,"display_name":target.display_name}}

@app.get("/direct-threads/{tid}/messages")
def direct_messages(tid:str,u:User=Depends(current_user),db:Session=Depends(get_db)):
    thread=db.get(DirectThread,tid)
    if not thread: raise HTTPException(404,"Direct thread not found")
    thread_member(thread,u.id)
    return [message_out(db,m) for m in reversed(db.query(DirectMessage).filter_by(thread_id=tid).order_by(DirectMessage.created_at.desc()).limit(500).all())]

@app.post("/direct-threads/{tid}/messages",status_code=201)
def send_direct_message(tid:str,x:DirectMessageIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    enforce_user_rate_limit(db,u.id,"direct-message",60,"Too many private messages; try again later")
    thread=db.get(DirectThread,tid)
    if not thread: raise HTTPException(404,"Direct thread not found")
    thread_member(thread,u.id)
    if not x.content.strip(): raise HTTPException(422,"Message cannot be empty")
    if x.client_request_id:
        old=db.query(DirectMessage).filter_by(thread_id=tid,sender_id=u.id,client_request_id=x.client_request_id).first()
        if old: return message_out(db,old)
    attachable(db,x.attachment_id,u.id,thread_id=tid)
    m=DirectMessage(thread_id=tid,sender_id=u.id,content=x.content,attachment_id=x.attachment_id,client_request_id=x.client_request_id); db.add(m)
    try: db.commit()
    except IntegrityError:
        db.rollback()
        if not x.client_request_id: raise
        existing=db.query(DirectMessage).filter_by(thread_id=tid,sender_id=u.id,client_request_id=x.client_request_id).first()
        if not existing: raise
        m=existing
    return message_out(db,m)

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

@app.post("/groups/{gid}/translate")
async def translate(gid,x:TranslationIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    enforce_user_rate_limit(db,u.id, "translate", 10, "Too many translation requests; please try again later")
    query=db.query(Agent).join(GroupAgent,GroupAgent.agent_id==Agent.id).filter(GroupAgent.group_id==gid,GroupAgent.active==True,Agent.provider!="mock")
    agent=db.get(Agent,x.agent_id) if x.agent_id else query.order_by(Agent.provider).first()
    if not agent or not db.query(GroupAgent).filter_by(group_id=gid,agent_id=agent.id,active=True).first(): raise HTTPException(503,"Attach an Ollama or cloud AI helper before translating")
    if agent.provider=="mock": raise HTTPException(503,"Mock helpers cannot translate; attach Ollama or a cloud AI helper")
    input_bound=512+sum(len(value.encode("utf-8")) for value in (x.text,x.target_language,agent.name,agent.role_description,agent.system_instructions))
    enforce_ai_quota(db, u.id, gid, reserved_tokens=512,input_token_upper_bound=input_bound)
    prompt=f"Translate the following message into {x.target_language}. Return only the translation, with no explanation:\n\n{x.text}"
    key=await provider_credential(db,agent)
    try:
        result=await bounded_generate(get_adapter(agent.provider,adapter_config()),agent=agent,messages=[{"role":"user","content":prompt}],memories=[],api_key=key)
    except ProviderError as exc: raise HTTPException(502,str(exc)) from exc
    audit(db,u.id,"ai.requested",agent,{"kind":"translation","target_language":x.target_language})
    audit(db,u.id,"message.translated",agent,{"target_language":x.target_language}); db.commit(); return {"translation":result.strip(),"target_language":x.target_language,"agent_id":agent.id}

def require_chatgpt_oauth_enabled():
    if not settings.chatgpt_subscription_oauth_enabled:
        raise HTTPException(503,"ChatGPT Subscription OAuth is disabled on this deployment")
    if not settings.chatgpt_subscription_host_id.startswith("urn:uuid:"):
        raise HTTPException(503,"ChatGPT Subscription host identity is not configured")

def chatgpt_connection_out(connection:ChatGPTConnection|None)->dict:
    if not connection: return {"connected":False,"status":"not_connected","scope_authorized":False}
    email=decrypt_chatgpt(connection.encrypted_account_email)
    masked=None
    if email and "@" in email:
        local,domain=email.split("@",1); masked=(local[:2]+"***@"+domain) if local else "***@"+domain
    return {"connected":connection.status=="connected","status":connection.status,"scope_authorized":REQUIRED_SCOPE in (connection.scopes or []),"account":masked,"expires_at":_utc(connection.expires_at),"last_error_code":connection.last_error_code}

@app.get("/model-connections/chatgpt")
def chatgpt_connection_status(u:User=Depends(current_user),db:Session=Depends(get_db)):
    result=chatgpt_connection_out(db.query(ChatGPTConnection).filter_by(user_id=u.id).first())
    result.update({"enabled":settings.chatgpt_subscription_oauth_enabled,"deployment_mode":settings.chatgpt_subscription_deployment_mode})
    return result

@app.post("/model-connections/chatgpt/connect")
def begin_chatgpt_connection(response:Response,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_chatgpt_oauth_enabled(); enforce_user_rate_limit(db,u.id,"chatgpt_connect",5,"Too many ChatGPT connection attempts")
    response.headers["Cache-Control"]="no-store"
    now=datetime.now(timezone.utc)
    db.query(ChatGPTOAuthImport).filter_by(user_id=u.id,used_at=None).update({ChatGPTOAuthImport.used_at:now},synchronize_session=False)
    raw=secrets.token_urlsafe(48)
    nonce=secrets.token_urlsafe(32)
    row=ChatGPTOAuthImport(user_id=u.id,token_hash=hashlib.sha256(raw.encode()).hexdigest(),encrypted_nonce=encrypt_chatgpt(nonce),expires_at=now+timedelta(minutes=10))
    db.add(row); db.flush(); audit(db,u.id,"chatgpt.connection.started",row); db.commit()
    return {"import_code":raw,"expires_at":_utc(row.expires_at),"helper":"scripts/connect-chatgpt.py"}

def oauth_import_row(db:Session,raw:str)->ChatGPTOAuthImport:
    row=db.query(ChatGPTOAuthImport).filter_by(token_hash=hashlib.sha256(raw.encode()).hexdigest(),used_at=None).first()
    expiry=row.expires_at.replace(tzinfo=timezone.utc) if row and row.expires_at.tzinfo is None else (row.expires_at if row else None)
    if not row or not expiry or expiry<datetime.now(timezone.utc): raise HTTPException(403,"ChatGPT connection code is invalid or expired")
    return row

@app.post("/model-connections/chatgpt/bootstrap")
def chatgpt_connection_bootstrap(x:ChatGPTBootstrap,request:Request,response:Response,db:Session=Depends(get_db)):
    require_chatgpt_oauth_enabled(); require_limit(db,f"chatgpt_bootstrap:{client_key(request)}",10,600,"Too many connection bootstrap attempts"); row=oauth_import_row(db,x.import_code)
    response.headers["Cache-Control"]="no-store"
    connection=db.query(ChatGPTConnection).filter_by(user_id=row.user_id).first()
    return {"host_id":settings.chatgpt_subscription_host_id,"client_id":connection.client_id if connection else None,"nonce":decrypt_chatgpt(row.encrypted_nonce)}

@app.post("/model-connections/chatgpt/import")
async def import_chatgpt_connection(x:ChatGPTCredentialImport,request:Request,response:Response,db:Session=Depends(get_db)):
    require_chatgpt_oauth_enabled(); require_limit(db,f"chatgpt_import:{client_key(request)}",10,600,"Too many credential import attempts")
    response.headers["Cache-Control"]="no-store"
    with quota_lock(db,f"chatgpt-import:{hashlib.sha256(x.import_code.encode()).hexdigest()}"):
        row=oauth_import_row(db,x.import_code)
        if not hmac.compare_digest(x.nonce,decrypt_chatgpt(row.encrypted_nonce) or ""): raise HTTPException(403,"OAuth nonce did not match this connection attempt")
        claims=await validate_id_token(x.id_token,x.client_id,x.nonce)
        subject=str(claims["sub"]); existing=db.query(ChatGPTConnection).filter_by(user_id=row.user_id).first()
        if existing:
            if existing.client_id!=x.client_id: raise HTTPException(403,"OAuth client identity changed; restart connection")
            if decrypt_chatgpt(existing.encrypted_identity_subject)!=subject: raise HTTPException(403,"This ChatGPT account does not match the existing connection")
            connection=existing
        else:
            connection=ChatGPTConnection(user_id=row.user_id,client_id=x.client_id,host_id=settings.chatgpt_subscription_host_id,encrypted_identity_subject=encrypt_chatgpt(subject),identity_subject_hash=subject_hash(subject)); db.add(connection)
        connection.encrypted_access_token=encrypt_chatgpt(x.access_token); connection.encrypted_refresh_token=encrypt_chatgpt(x.refresh_token); connection.encrypted_id_token=encrypt_chatgpt(x.id_token)
        connection.encrypted_account_email=encrypt_chatgpt(str(claims.get("email"))) if claims.get("email") else None
        # F-21: never trust caller-supplied scopes. Start fail-closed with no
        # granted scope; scopes are populated only by the provider-verified
        # refresh in access_token_for (chatgpt_subscription.py).
        connection.scopes=[]; connection.expires_at=datetime.now(timezone.utc)+timedelta(seconds=x.expires_in); connection.earliest_refresh_at=x.earliest_refresh_at
        connection.status="connected"; connection.last_error_code=None; row.used_at=datetime.now(timezone.utc)
        db.flush(); audit(db,row.user_id,"chatgpt.connection.imported",connection,{"scope_authorized":REQUIRED_SCOPE in connection.scopes}); db.commit()
        return chatgpt_connection_out(connection)

@app.get("/model-connections/chatgpt/models")
async def chatgpt_models(u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_chatgpt_oauth_enabled(); connection=db.query(ChatGPTConnection).filter_by(user_id=u.id).first()
    if not connection: raise HTTPException(409,"Connect ChatGPT first")
    expiry=connection.expires_at.replace(tzinfo=timezone.utc) if connection.expires_at and connection.expires_at.tzinfo is None else connection.expires_at
    locked=False
    if not expiry or expiry<=datetime.now(timezone.utc)+timedelta(minutes=2):
        connection=db.query(ChatGPTConnection).filter_by(user_id=u.id).with_for_update().populate_existing().first(); locked=True
    try:
        token=await access_token_for(db,connection)
        if locked: db.commit()
        return {"models":await discover_models(token)}
    except ChatGPTOAuthError as exc: raise HTTPException(exc.status_code,str(exc)) from exc

@app.delete("/model-connections/chatgpt")
async def disconnect_chatgpt(u:User=Depends(current_user),db:Session=Depends(get_db)):
    connection=db.query(ChatGPTConnection).filter_by(user_id=u.id).first()
    if not connection: return {"disconnected":True,"revocation_confirmed":True}
    # Stop new and in-flight use before the remote revocation request. Revocation
    # can be slow or temporarily unavailable, but local authorization must end now.
    connection.status="disconnecting"; db.commit()
    agent_ids={row[0] for row in db.query(Agent.id).filter_by(owner_id=u.id,provider="chatgpt_subscription").all()}
    cancel_generations_for_agents(agent_ids)
    revocation_confirmed=True
    try: await revoke_connection(connection)
    except ChatGPTOAuthError: revocation_confirmed=False
    connection.encrypted_access_token=None; connection.encrypted_refresh_token=None; connection.encrypted_id_token=None; connection.status="disconnected"; connection.last_error_code=None
    audit(db,u.id,"chatgpt.connection.disconnected",connection,{"revocation_confirmed":revocation_confirmed}); db.commit()
    return {"disconnected":True,"revocation_confirmed":revocation_confirmed}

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

def new_agent(x:AgentIn,u:User,db:Session)->Agent:
    enforce_user_rate_limit(db,u.id,"agent-create",10,"Too many Agents created; try again later")
    if db.query(Agent).filter_by(owner_id=u.id).count()>=50: raise HTTPException(422,"Agent limit reached")
    public_providers={"openai","chatgpt_subscription","gemini","anthropic","ollama","openai_compatible"}
    test_providers={"mock"} if settings.environment.lower()=="test" else set()
    if x.provider not in public_providers|test_providers: raise HTTPException(422,"Unsupported provider")
    if x.provider=="chatgpt_subscription":
        if not settings.chatgpt_subscription_oauth_enabled: raise HTTPException(503,"ChatGPT Subscription is not enabled on this deployment")
        if x.api_key: raise HTTPException(422,"ChatGPT Subscription does not accept API keys")
        connection=db.query(ChatGPTConnection).filter_by(user_id=u.id,status="connected").first()
        if not connection or REQUIRED_SCOPE not in (connection.scopes or []): raise HTTPException(409,"Connect ChatGPT and authorize plan usage before creating this Agent")
    return Agent(owner_id=u.id,name=x.name,provider=x.provider,model=x.model,role_description=x.role_description,system_instructions=x.system_instructions,max_output_tokens=min(x.max_output_tokens,4096),temperature=x.temperature,encrypted_api_key=cipher().encrypt(x.api_key.encode()).decode() if x.api_key else None)

@app.post("/agents",status_code=201)
def create_agent(x:AgentIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    a=new_agent(x,u,db); db.add(a); db.commit(); return agent_out(a)
@app.get("/agents")
def list_agents(u:User=Depends(current_user),db:Session=Depends(get_db)): return [agent_out(a) for a in db.query(Agent).filter_by(owner_id=u.id).order_by(Agent.name).all()]
@app.patch("/agents/{aid}")
def update_agent(aid:str,x:AgentPatch,u:User=Depends(current_user),db:Session=Depends(get_db)):
    a=db.get(Agent,aid)
    if not a or a.owner_id!=u.id: raise HTTPException(404,"Agent not found")
    if a.provider=="chatgpt_subscription" and x.api_key is not None:
        raise HTTPException(422,"ChatGPT Subscription does not accept API keys")
    for key in ("name","model","role_description","system_instructions","temperature"):
        value=getattr(x,key)
        if value is not None:setattr(a,key,value)
    if x.max_output_tokens is not None:a.max_output_tokens=min(x.max_output_tokens,4096)
    if x.api_key is not None:a.encrypted_api_key=cipher().encrypt(x.api_key.encode()).decode() if x.api_key else None
    audit(db,u.id,"agent.updated",a); db.commit(); return agent_out(a)
@app.delete("/agents/{aid}")
async def delete_agent(aid:str,u:User=Depends(current_user),db:Session=Depends(get_db)):
    # Round 10 round 19: there was no way to delete an agent at all —
    # detach only removed it from one room, and the row (with its stored
    # credential) lingered in the owner's list forever. Deleting is
    # owner-only, and reuses the account-deletion cleanup set for that
    # one agent: its room messages, its room links, and its memories go
    # with it, so nothing is left pointing at a missing agent id.
    a=db.get(Agent,aid)
    if not a: raise HTTPException(404,"Agent not found")
    if a.owner_id!=u.id: raise HTTPException(403,"Only the Agent's owner can delete it")
    cancel_generations_for_agents({aid})
    db.query(Message).filter((Message.sender_type=="agent")&(Message.sender_id==aid)).delete(synchronize_session=False)
    db.query(GroupAgent).filter_by(agent_id=aid).delete(synchronize_session=False)
    db.query(Memory).filter(Memory.agent_id==aid).delete(synchronize_session=False)
    audit(db,u.id,"agent.deleted",a); db.delete(a); db.commit(); return {"ok":True}
@app.post("/groups/{gid}/agents")
def attach_agent(gid,x:AttachAgent,u:User=Depends(current_user),db:Session=Depends(get_db)):
    m=require_member(db,u.id,gid); a=db.get(Agent,x.agent_id)
    if not a: raise HTTPException(404,"Agent not found")
    existing=db.query(GroupAgent).filter_by(group_id=gid,agent_id=a.id).first()
    if existing:
        # F-22: re-activating or reconfiguring an existing link needs the same
        # dual check as a new attach: room owner AND agent owner.
        if m.role!="owner" or a.owner_id!=u.id: raise HTTPException(403,"Room owner and Agent ownership required")
    elif m.role!="owner" or a.owner_id!=u.id:
        raise HTTPException(403,"Room owner and Agent ownership required")
    if existing:
        if x.proactive_enabled and not existing.proactive_enabled: existing.last_proactive_at=None
        existing.active=True; existing.can_read_group_memory=x.can_read_group_memory; existing.proactive_enabled=x.proactive_enabled; existing.proactive_on_agent_messages=x.proactive_on_agent_messages; existing.proactive_cooldown_seconds=x.proactive_cooldown_seconds; existing.proactive_daily_limit=x.proactive_daily_limit
    else: db.add(GroupAgent(group_id=gid,agent_id=a.id,can_read_group_memory=x.can_read_group_memory,proactive_enabled=x.proactive_enabled,proactive_on_agent_messages=x.proactive_on_agent_messages,proactive_cooldown_seconds=x.proactive_cooldown_seconds,proactive_daily_limit=x.proactive_daily_limit))
    audit(db,u.id,"agent.attached",a,{"group_id":gid})
    db.commit(); return {"ok":True}

@app.post("/groups/{gid}/agents/new",status_code=201)
def create_and_attach_agent(gid,x:CreateAttachedAgent,u:User=Depends(current_user),db:Session=Depends(get_db)):
    membership=require_member(db,u.id,gid)
    group=db.get(Group,gid)
    if membership.role!="owner" and not group.members_can_add_agents: raise HTTPException(403,"The room owner has not allowed members to add AI helpers")
    a=new_agent(x,u,db); db.add(a); db.flush()
    db.add(GroupAgent(group_id=gid,agent_id=a.id,can_read_group_memory=x.can_read_group_memory,proactive_enabled=x.proactive_enabled,proactive_on_agent_messages=x.proactive_on_agent_messages,proactive_cooldown_seconds=x.proactive_cooldown_seconds,proactive_daily_limit=x.proactive_daily_limit))
    audit(db,u.id,"agent.created_and_attached",a,{"group_id":gid}); db.commit(); return agent_out(a)
@app.delete("/groups/{gid}/agents/{aid}")
async def detach_agent(gid,aid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    m=require_member(db,u.id,gid)
    link=db.query(GroupAgent).filter_by(group_id=gid,agent_id=aid,active=True).first()
    if not link:raise HTTPException(404,"Attached agent not found")
    agent=db.get(Agent,aid)
    if m.role!="owner" and (not agent or agent.owner_id!=u.id):raise HTTPException(403,"Only the room owner or this Agent's owner can remove it")
    link.active=False; audit(db,u.id,"agent.detached",agent,{"group_id":gid}); db.commit()
    task=running.get(f"{gid}:{aid}")
    if task and hasattr(task,"cancel"): task.cancel()
    return {"ok":True}

@app.get("/groups/{gid}/messages")
def messages(gid,q:str|None=None,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); query=db.query(Message).filter_by(group_id=gid)
    if q:
        # Split on whitespace: every word must match (AND), so a
        # two-word query finds the message instead of demanding the
        # literal string with its space (round 9 round 9 — "周六 聚餐"
        # used to return nothing while "周六聚餐" matched). Each term
        # is escaped the same way the whole query was before.
        for term in [t for t in q[:200].split() if t]:
            escaped=term.replace("\\","\\\\").replace("%","\\%").replace("_","\\_")
            query=query.filter(Message.content.ilike(f"%{escaped}%",escape="\\"))
    return messages_out_for_user(db,list(reversed(query.order_by(Message.created_at.desc()).limit(500).all())),u.id)
@app.get("/groups/{gid}/pinned")
def pinned_messages(gid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); return messages_out_for_user(db,db.query(Message).filter_by(group_id=gid).filter(Message.pinned_at.is_not(None)).order_by(Message.pinned_at.desc()).all(),u.id)
@app.post("/groups/{gid}/messages/{mid}/pin")
async def toggle_pin(gid,mid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    member=require_member(db,u.id,gid)
    if member.role!="owner": raise HTTPException(403,"Owner role required to pin messages")
    message=db.get(Message,mid)
    if not message or message.group_id!=gid: raise HTTPException(404,"Message not found")
    if message.pinned_at: message.pinned_at=None; message.pinned_by=None; active=False
    else: message.pinned_at=datetime.now(timezone.utc); message.pinned_by=u.id; active=True
    db.commit(); payload=message_out(db,message); await hub.emit(gid,{"type":"message.pinned","data":payload}); return {**payload,"active":active}
@app.post("/groups/{gid}/messages/{mid}/save")
def toggle_saved(gid,mid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); message=db.get(Message,mid)
    if not message or message.group_id!=gid: raise HTTPException(404,"Message not found")
    saved=db.query(SavedMessage).filter_by(message_id=mid,user_id=u.id).first()
    if saved: db.delete(saved); active=False
    else: db.add(SavedMessage(message_id=mid,user_id=u.id)); active=True
    db.commit(); return {"active":active,"message_id":mid}
@app.get("/groups/{gid}/saved")
def saved_messages(gid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    messages=db.query(Message).join(SavedMessage,SavedMessage.message_id==Message.id).filter(SavedMessage.user_id==u.id,Message.group_id==gid).order_by(SavedMessage.created_at.desc()).all()
    return messages_out_for_user(db,messages,u.id)
@app.get("/groups/{gid}/messages/{mid}/history")
def message_history(gid,mid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); message=db.get(Message,mid)
    if not message or message.group_id!=gid: raise HTTPException(404,"Message not found")
    return [out(x) for x in db.query(MessageEditHistory).filter_by(message_id=mid).order_by(MessageEditHistory.created_at.desc()).all()]
@app.post("/groups/{gid}/messages/{mid}/forward",status_code=201)
async def forward_message(gid,mid,x:ForwardIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); original=db.get(Message,mid)
    if not original or original.group_id!=gid: raise HTTPException(404,"Message not found")
    prefix=f"{x.content_prefix.strip()}\n\n" if x.content_prefix and x.content_prefix.strip() else ""
    # Carry the attachment across: forwarding a photo used to drop it
    # (the copy rendered with no Preview button and no hint anything was
    # lost). Voice messages are attachments too, so they ride along.
    message=Message(group_id=gid,sender_type="human",sender_id=u.id,content=f"{prefix}↪ {original.content}",forwarded_from_id=mid,attachment_id=original.attachment_id,client_request_id=f"forward:{u.id}:{mid}:{secrets.token_hex(8)}")
    db.add(message); db.commit(); payload=message_out(db,message); await hub.emit(gid,{"type":"message","data":payload}); return payload
@app.patch("/groups/{gid}/messages/{mid}")
async def edit_message(gid,mid,x:MessagePatch,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); m=db.get(Message,mid)
    if not m or m.group_id!=gid or m.sender_type!="human" or m.sender_id!=u.id:raise HTTPException(404,"Editable message not found")
    if not x.content.strip(): raise HTTPException(422,"Message cannot be empty")
    if m.content!=x.content:
        db.add(MessageEditHistory(message_id=m.id,editor_id=u.id,content=m.content)); m.content=x.content; m.edited_at=datetime.now(timezone.utc)
    db.commit(); payload=message_out(db,m); await hub.emit(gid,{"type":"message.updated","data":payload}); return payload
@app.delete("/groups/{gid}/messages/{mid}")
async def delete_message(gid,mid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); m=db.get(Message,mid)
    if not m or m.group_id!=gid or m.sender_type!="human" or m.sender_id!=u.id:raise HTTPException(404,"Deletable message not found")
    attachment_id=m.attachment_id
    db.delete(m); db.flush()
    # F-17: delete Remember copies derived from this message, same as retention does.
    db.query(Memory).filter(Memory.source_message_id==mid).delete(synchronize_session=False)
    if attachment_id and not db.query(Message).filter_by(attachment_id=attachment_id).first() and not db.query(DirectMessage).filter_by(attachment_id=attachment_id).first():
        attachment=db.get(Attachment,attachment_id)
        if attachment:
            (Path(settings.uploads_dir)/attachment.stored_name).unlink(missing_ok=True)
            db.delete(attachment)
    db.commit(); await hub.emit(gid,{"type":"message.deleted","id":mid}); return {"ok":True}
@app.post("/groups/{gid}/messages/{mid}/reactions")
async def toggle_reaction(gid,mid,x:ReactionIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    message=db.get(Message,mid)
    if not message or message.group_id!=gid: raise HTTPException(404,"Message not found")
    allowed={"👍","❤️","😂","🎉","😮","🙏"}
    if x.emoji not in allowed: raise HTTPException(422,"Unsupported reaction")
    existing=db.query(Reaction).filter_by(message_id=mid,user_id=u.id,emoji=x.emoji).first()
    if existing: db.delete(existing); active=False
    else: db.add(Reaction(message_id=mid,user_id=u.id,emoji=x.emoji)); active=True
    db.commit(); payload=message_out(db,message); payload["active"]=active; await hub.emit(gid,{"type":"message.reactions","id":mid,"reactions":payload["reactions"]}); return payload
@app.post("/groups/{gid}/messages/{mid}/remember",status_code=201)
def remember_message(gid,mid,x:RememberIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    message=db.get(Message,mid)
    if not message or message.group_id!=gid: raise HTTPException(404,"Message not found")
    if x.visibility!="group": raise HTTPException(422,"One-click remember currently supports group memory only")
    existing=db.query(Memory).filter_by(owner_id=u.id,group_id=gid,source_message_id=mid,visibility="group",revoked=False).first()
    if existing: return out(existing)
    memory=Memory(content=message.content,owner_id=u.id,group_id=gid,visibility="group",source_message_id=mid)
    db.add(memory); db.flush(); audit(db,u.id,"memory.created_from_message",memory,{"message_id":mid}); db.commit(); return out(memory)
@app.get("/groups/{gid}/events")
def list_events(gid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); return [out(x) for x in db.query(FamilyEvent).filter_by(group_id=gid).order_by(FamilyEvent.starts_at).all()]
@app.post("/groups/{gid}/events",status_code=201)
def create_event(gid,x:EventIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    if x.ends_at is not None and _utc(x.ends_at)<=_utc(x.starts_at): raise HTTPException(422,"End time must be after the start time")
    event=FamilyEvent(group_id=gid,title=x.title,starts_at=x.starts_at,ends_at=x.ends_at,location=x.location,reminder_minutes=x.reminder_minutes,created_by=u.id); db.add(event); db.flush(); audit(db,u.id,"event.created",event); db.commit(); return out(event)
@app.delete("/groups/{gid}/events/{eid}")
def delete_event(gid,eid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    membership=require_member(db,u.id,gid); event=db.get(FamilyEvent,eid)
    if not event or event.group_id!=gid: raise HTTPException(404,"Event not found")
    if event.created_by!=u.id and membership.role!="owner": raise HTTPException(403,"Event owner or room owner required")
    db.delete(event); db.commit(); return {"ok":True}
@app.patch("/groups/{gid}/events/{eid}")
def update_event(gid,eid,x:EventPatch,u:User=Depends(current_user),db:Session=Depends(get_db)):
    membership=require_member(db,u.id,gid); event=db.get(FamilyEvent,eid)
    if not event or event.group_id!=gid: raise HTTPException(404,"Event not found")
    if event.created_by!=u.id and membership.role!="owner": raise HTTPException(403,"Event owner or room owner required")
    if x.title is not None:event.title=x.title
    if x.starts_at is not None:event.starts_at=x.starts_at
    if "ends_at" in x.model_fields_set:event.ends_at=x.ends_at
    if "location" in x.model_fields_set:event.location=x.location
    if x.reminder_minutes is not None:event.reminder_minutes=x.reminder_minutes
    # Compare through _utc: under sqlite the stored datetimes come back
    # naive while the request body parses to aware ones, and mixing the
    # two raises TypeError (round 10 round 18 probe caught it).
    if event.ends_at is not None and _utc(event.ends_at)<=_utc(event.starts_at): raise HTTPException(422,"End time must be after the start time")
    audit(db,u.id,"event.updated",event); db.commit(); return out(event)
@app.get("/groups/{gid}/notifications")
def get_notifications(gid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); pref=db.query(NotificationPreference).filter_by(group_id=gid,user_id=u.id).first()
    if not pref: pref=NotificationPreference(group_id=gid,user_id=u.id); db.add(pref); db.commit()
    return out(pref)
@app.put("/groups/{gid}/notifications")
def update_notifications(gid,x:NotificationPatch,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); pref=db.query(NotificationPreference).filter_by(group_id=gid,user_id=u.id).first()
    if not pref: pref=NotificationPreference(group_id=gid,user_id=u.id); db.add(pref)
    pref.notify_messages=x.notify_messages; pref.notify_mentions=x.notify_mentions; pref.quiet_hours=x.quiet_hours.model_dump() if x.quiet_hours else {}; db.commit(); return out(pref)
@app.post("/groups/{gid}/summary")
async def summarize_group(gid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    agent=db.query(Agent).join(GroupAgent,GroupAgent.agent_id==Agent.id).filter(GroupAgent.group_id==gid,GroupAgent.active==True,Agent.provider!="mock").order_by(Agent.name).first()
    if not agent: raise HTTPException(503,"Add an Ollama or cloud helper before requesting a summary")
    enforce_ai_quota(db,u.id,gid,reserved_tokens=384,input_token_upper_bound=estimated_room_context_token_upper_bound(db,gid,agent.id,u.id,40))
    audit(db,u.id,"ai.requested",agent,{"kind":"room_summary"}); db.commit()
    with SessionLocal() as scoped:
        messages=scoped.query(Message).filter_by(group_id=gid).order_by(Message.created_at.desc()).limit(40).all()[::-1]
        memories=GroupState(scoped).visible_to_agent(agent.id,gid,u.id)
        key=await provider_credential(db,agent)
    prompt="Summarize this family/friends room in the user's language. Keep it short: decisions, open questions, and next steps. Do not invent facts.\n"+"\n".join(f"{z.sender_type}: {z.content}" for z in messages)
    text=await bounded_generate(get_adapter(agent.provider,adapter_config()),agent=agent,messages=[{"role":"user","content":prompt}],memories=memories,api_key=key,max_output_tokens=384)
    return {"summary":text,"agent_id":agent.id}
@app.post("/groups/{gid}/quiet-summary")
async def quiet_summary(gid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    # Like Room summary, this needs a real (non-mock) helper: the mock
    # adapter only echoes the prompt's first 240 chars, so a mock-only
    # room got the instruction text back truncated mid-word instead of
    # a summary (round 9 round 9).
    agent=db.query(Agent).join(GroupAgent,GroupAgent.agent_id==Agent.id).filter(GroupAgent.group_id==gid,GroupAgent.active==True,Agent.provider!="mock").order_by(Agent.name).first()
    if not agent: raise HTTPException(503,"Add an Ollama or cloud helper before reducing room noise")
    enforce_ai_quota(db,u.id,gid,reserved_tokens=256,input_token_upper_bound=estimated_room_context_token_upper_bound(db,gid,agent.id,u.id,25))
    audit(db,u.id,"ai.requested",agent,{"kind":"quiet_summary"}); db.commit()
    with SessionLocal() as scoped:
        messages=scoped.query(Message).filter_by(group_id=gid).order_by(Message.created_at.desc()).limit(25).all()[::-1]
        memories=GroupState(scoped).visible_to_agent(agent.id,gid,u.id)
        key=await provider_credential(db,agent)
    prompt=("Reduce noise in this friends/family chat. Summarize only useful themes, decisions, "
            "open questions, and next steps from the recent messages below. Use at most 4 short bullets. "
            "Do not invent facts, do not repeat every message, and say 'Nothing urgent' if there is no actionable topic.\n"+
            "\n".join(f"{z.sender_type}: {z.content[:500]}" for z in messages))
    text=await bounded_generate(get_adapter(agent.provider,adapter_config()),agent=agent,messages=[{"role":"user","content":prompt}],memories=memories,api_key=key,max_output_tokens=256)
    return {"summary":text,"agent_id":agent.id,"message_count":len(messages)}
@app.get("/groups/{gid}/suggestions")
def suggestions(gid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); latest=db.query(Message).filter_by(group_id=gid).order_by(Message.created_at.desc()).first()
    cards=[{"id":"summary","title":"Summarize this room","prompt":"Give us a short summary of decisions and next steps."},{"id":"plan","title":"Ask for next steps","prompt":"Turn the latest discussion into three practical next steps."},{"id":"question","title":"Find the open question","prompt":"What important question have we not answered yet?"}]
    if latest and "?" in latest.content: cards.insert(0,{"id":"answer","title":"Help answer the latest question","prompt":"Help the family answer the latest question with two simple options."})
    return cards[:4]
@app.get("/groups/{gid}/digest")
def room_digest(gid,period:str="day",u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    days=7 if period=="week" else 1
    since=datetime.now(timezone.utc)-timedelta(days=days)
    messages=db.query(Message).filter(Message.group_id==gid,Message.created_at>=since).order_by(Message.created_at).all()
    decisions=db.query(Decision).filter(Decision.group_id==gid,Decision.created_at>=since).order_by(Decision.created_at.desc()).all()
    actions=db.query(ActionItem).filter(ActionItem.group_id==gid,ActionItem.status!="DONE").order_by(ActionItem.created_at.desc()).all()
    events=db.query(FamilyEvent).filter(FamilyEvent.group_id==gid,FamilyEvent.starts_at>=datetime.now(timezone.utc)).order_by(FamilyEvent.starts_at).limit(8).all()
    return {"period":period,"since":since,"message_count":len(messages),"highlights":[{"sender_type":m.sender_type,"content":m.content[:240],"created_at":_utc(m.created_at)} for m in messages[-8:]],"decisions":[{"title":d.title,"state":d.state,"description":d.description} for d in decisions[:8]],"open_actions":[{"title":a.title,"status":a.status,"due_at":_utc(a.due_at),"owner_id":a.owner_id} for a in actions[:8]],"upcoming_events":[{"title":e.title,"starts_at":_utc(e.starts_at),"location":e.location} for e in events]}
@app.post("/groups/{gid}/messages/{mid}/feedback")
def feedback(gid,mid,x:FeedbackIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); message=db.get(Message,mid)
    if not message or message.group_id!=gid or message.sender_type!="agent": raise HTTPException(422,"Feedback is only available for Agent messages")
    item=db.query(AgentFeedback).filter_by(message_id=mid,user_id=u.id).first()
    if item: item.rating=x.rating; item.note=x.note
    else: db.add(AgentFeedback(message_id=mid,user_id=u.id,rating=x.rating,note=x.note))
    db.commit(); return {"ok":True,"rating":x.rating}
@app.post("/groups/{gid}/messages/{mid}/share")
def create_share_link(gid,mid,x:ShareLinkIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    membership=require_member(db,u.id,gid); message=db.get(Message,mid)
    if not message or message.group_id!=gid: raise HTTPException(404,"Message not found")
    # Audit batch A: a share link makes a private room message readable
    # by anyone holding the URL, so only its sender (or the room owner)
    # may create one — not any member for someone else's message.
    if message.sender_id!=u.id and membership.role!="owner": raise HTTPException(403,"Only the message sender or room owner can share this message")
    token=secrets.token_urlsafe(32); link=ShareLink(message_id=mid,created_by=u.id,token_hash=hashlib.sha256(token.encode()).hexdigest(),expires_at=datetime.now(timezone.utc)+timedelta(hours=x.expires_hours)); db.add(link); db.flush(); audit(db,u.id,"message.share_created",link,{"message_id":mid}); db.commit()
    return {"id":link.id,"url":f"/shared/messages/{token}","expires_at":link.expires_at}
@app.get("/groups/{gid}/share-links")
def list_share_links(gid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    membership=require_member(db,u.id,gid)
    rows=db.query(ShareLink).join(Message,Message.id==ShareLink.message_id).filter(Message.group_id==gid)
    if membership.role!="owner": rows=rows.filter(ShareLink.created_by==u.id)
    return [{"id":row.id,"message_id":row.message_id,"expires_at":row.expires_at,"revoked":row.revoked,"created_at":row.created_at} for row in rows.order_by(ShareLink.created_at.desc()).limit(100).all()]
@app.delete("/groups/{gid}/share-links/{sid}")
def revoke_share_link(gid,sid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    membership=require_member(db,u.id,gid); link=db.get(ShareLink,sid); message=db.get(Message,link.message_id) if link else None
    if not link or not message or message.group_id!=gid: raise HTTPException(404,"Share link not found")
    if link.created_by!=u.id and membership.role!="owner": raise HTTPException(403,"Share link owner or room owner required")
    link.revoked=True; db.commit(); return {"ok":True}
@app.get("/shared/messages/{token}")
def read_shared_message(token:str,db:Session=Depends(get_db)):
    hashed=hashlib.sha256(token.encode()).hexdigest(); link=db.query(ShareLink).filter_by(token_hash=hashed,revoked=False).first()
    expires_at=link.expires_at.replace(tzinfo=timezone.utc) if link and link.expires_at.tzinfo is None else (link.expires_at if link else None)
    if not link or expires_at < datetime.now(timezone.utc): raise HTTPException(404,"Share link expired or unavailable")
    message=db.get(Message,link.message_id)
    if not message: raise HTTPException(404,"Message unavailable")
    return {"content":message.content,"sender_type":message.sender_type,"created_at":message.created_at,"expires_at":expires_at}
@app.post("/groups/{gid}/messages",status_code=201)
async def send_message(gid,x:MessageIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    if not x.content.strip(): raise HTTPException(422,"Message cannot be empty")
    enforce_user_rate_limit(db,u.id, "message", 60, "Too many messages; please try again later")
    if x.client_request_id:
        old=db.query(Message).filter_by(group_id=gid,sender_id=u.id,client_request_id=x.client_request_id).first()
        if old:return message_out(db,old)
    attachable(db,x.attachment_id,u.id,group_id=gid)
    if x.reply_to_id:
        parent=db.get(Message,x.reply_to_id)
        if not parent or parent.group_id!=gid: raise HTTPException(422,"Reply target must belong to this group")
    m=Message(group_id=gid,sender_type="human",sender_id=u.id,content=x.content,attachment_id=x.attachment_id,client_request_id=x.client_request_id,reply_to_id=x.reply_to_id); db.add(m)
    try: db.flush()
    except IntegrityError:
        db.rollback()
        if not x.client_request_id: raise
        existing=db.query(Message).filter_by(group_id=gid,sender_id=u.id,client_request_id=x.client_request_id).first()
        if not existing: raise
        return message_out(db,existing)
    create_message_notifications(db,m); db.commit(); await hub.emit(gid,{"type":"message","data":message_out(db,m)})
    names=re.findall(r"@([\w-]+)",x.content)
    agents=db.query(Agent).join(GroupAgent,GroupAgent.agent_id==Agent.id).filter(GroupAgent.group_id==gid,GroupAgent.active==True).all()
    mentioned={n.lower() for n in names}
    selected=[a for a in agents if a.name.lower() in mentioned and f"{gid}:{a.id}" not in running][:4]
    _skipped=[a for a in agents if a.name.lower() in mentioned and f"{gid}:{a.id}" in running]
    for _a in _skipped:
        # A mention sent while this agent is already running used to be
        # silently dropped, so consecutive @agent messages only ever got
        # a reply to the first one. Queue it: run_agent drains the queue
        # when the current run finishes.
        # F-24: cap the per-agent pending queue at 5. The queue is otherwise
        # unbounded (message send is rate-limited to 60/min) and a long free
        # queue monopolizes the single global AI slot. Excess mentions are
        # dropped, never generated.
        _queue=pending_mentions.setdefault(f"{gid}:{_a.id}",[])
        if len(_queue)>=5:
            gen_log.info("gen mention dropped queue full gid=%s aid=%s provider=%s", gid, _a.id, _a.provider)
            continue
        _queue.append((m.id,u.id))
        gen_log.info("gen mention queued already running gid=%s aid=%s provider=%s", gid, _a.id, _a.provider)
    proactive = None
    if not selected and not _skipped:
        proactive = proactive_candidate(db,gid,u.id,set(),agent_messages=False)
        if proactive:
            selected=[proactive[2]]
    if selected:
        input_token_upper_bound=sum(estimated_room_context_token_upper_bound(db,gid,a.id,u.id) for a in selected)
        enforce_ai_quota(db, u.id, gid, len(selected),sum(min(a.max_output_tokens,MAX_PROACTIVE_OUTPUT_TOKENS) if proactive else a.max_output_tokens for a in selected),input_token_upper_bound)
        if proactive:
            _, link, agent = proactive
            link.last_proactive_at=datetime.now(timezone.utc)
            audit(db,u.id,"ai.proactive.requested",link,{"group_id":gid,"agent_id":agent.id,"kind":"human_message"})
        for selected_agent in selected:
            audit(db,u.id,"ai.requested",selected_agent,{"kind":"proactive_agent_message" if proactive else "agent_message","agent_count":len(selected)})
        db.commit()
    for a in selected:
        key=f"{gid}:{a.id}"
        if key not in running:
            running_requesters[key]=u.id
            running[key]=asyncio.create_task(run_agent(gid,a.id,m.id,u.id,"proactive" if proactive else "mention"))
    return message_out(db,m)
async def run_agent(gid,aid,mid,requester,trigger="mention"):
    key=f"{gid}:{aid}"
    _cancelled=False
    _t0 = time.monotonic()
    await hub.emit(gid,{"type":"agent.started","agent_id":aid,"trigger":trigger})
    gen_log.info("gen started gid=%s aid=%s trigger=%s", gid, aid, trigger)
    try:
        with SessionLocal() as db:
            a=db.get(Agent,aid); src=db.get(Message,mid); require_member(db,requester,gid)
            link=db.query(GroupAgent).filter_by(group_id=gid,agent_id=aid,active=True).first()
            requester_row=db.get(User,requester)
            if not a or not src or not link or not requester_row: raise HTTPException(403,"Generation authorization expired")
            requester_token_version=requester_row.token_version
            memories=GroupState(db).visible_to_agent(aid,gid,requester)
            msgs=db.query(Message).filter_by(group_id=gid).order_by(Message.created_at.desc()).limit(20).all()[::-1]
            api_key=await provider_credential(db,a)
            prompt=[{"role":"assistant" if z.sender_type=="agent" else "user","content":z.content} for z in msgs]
            if trigger != "mention":
                prompt.insert(0,{"role":"user","content":"You are participating proactively but sparingly. Reply when the latest message asks a question, requests help, proposes a plan, expresses uncertainty, or when you can add a concrete and useful contribution. Keep social replies brief and natural. Do not greet, repeat, or respond only to acknowledge. If a reply would not help, return exactly NO_REPLY."})
        streamed_live=False
        async def publish_authorized_chunk(content):
            nonlocal streamed_live
            # A generation can outlive the permission that started it. Check
            # every streamed fragment before exposing generated content.
            with SessionLocal() as auth_db:
                current=auth_db.get(User,requester)
                membership=auth_db.query(Membership).filter_by(group_id=gid,user_id=requester,active=True).first()
                active_link=auth_db.query(GroupAgent).filter_by(group_id=gid,agent_id=aid,active=True).first()
                active_agent=auth_db.get(Agent,aid)
                owner_connection=True
                if active_agent and active_agent.provider=="chatgpt_subscription":
                    owner_connection=auth_db.query(ChatGPTConnection).filter_by(user_id=active_agent.owner_id,status="connected").first()
                if not current or current.token_version!=requester_token_version or not membership or not active_link or not active_agent or not owner_connection:
                    raise GenerationAuthorizationExpired()
            streamed_live=True
            await hub.emit(gid,{"type":"agent.chunk","agent_id":aid,"content":content})
        generation_kwargs={"agent":a,"messages":prompt,"memories":memories,"api_key":api_key,"max_output_tokens":min(a.max_output_tokens,MAX_PROACTIVE_OUTPUT_TOKENS) if trigger != "mention" else a.max_output_tokens}
        # Mentioned local agents can stream immediately. Proactive runs stay
        # buffered so NO_REPLY is never shown as user-visible output.
        if a.provider in {"ollama","chatgpt_subscription","gemini"} and trigger=="mention": generation_kwargs["on_chunk"]=publish_authorized_chunk
        gen_log.info("gen calling provider gid=%s aid=%s provider=%s model=%s", gid, aid, a.provider, a.model)
        text=await bounded_generate(get_adapter(a.provider,adapter_config()),**generation_kwargs)
        gen_log.info("gen provider returned gid=%s aid=%s streamed=%s text_len=%d elapsed=%.1fs", gid, aid, streamed_live, len(text or ""), time.monotonic() - _t0)
        if trigger != "mention" and text.strip().upper()=="NO_REPLY":
            await hub.emit(gid,{"type":"agent.noop","agent_id":aid,"trigger":trigger,"reason":"No useful contribution"})
            return
        # The model call can take minutes. Re-check every mutable permission
        # boundary before publishing anything generated with the old grant.
        with SessionLocal() as db:
            current=db.get(User,requester)
            membership=db.query(Membership).filter_by(group_id=gid,user_id=requester,active=True).first()
            link=db.query(GroupAgent).filter_by(group_id=gid,agent_id=aid,active=True).first()
            active_agent=db.get(Agent,aid)
            owner_connection=True
            if active_agent and active_agent.provider=="chatgpt_subscription":
                owner_connection=db.query(ChatGPTConnection).filter_by(user_id=active_agent.owner_id,status="connected").first()
            if not current or current.token_version!=requester_token_version or not membership or not link or not active_agent or not owner_connection:
                await hub.emit(gid,{"type":"agent.cancelled","agent_id":aid,"reason":"Authorization changed"})
                return
            if not streamed_live:
                assembled=""
                for word in text.split(" "):
                    assembled+=(" " if assembled else "")+word
                    await hub.emit(gid,{"type":"agent.chunk","agent_id":aid,"content":assembled})
                    await asyncio.sleep(.001)
            reply=Message(group_id=gid,sender_type="agent",sender_id=aid,content=text); db.add(reply); db.commit(); payload=message_out(db,reply)
            gen_log.info("gen reply saved gid=%s aid=%s elapsed=%.1fs", gid, aid, time.monotonic() - _t0)
        await hub.emit(gid,{"type":"message","data":payload})
        if trigger != "agent_relay":
            with SessionLocal() as db:
                relay=proactive_candidate(db,gid,requester,{aid},agent_messages=True)
                if relay:
                    _, link, _ = relay
                    link.last_proactive_at=datetime.now(timezone.utc)
                    enforce_ai_quota(db,requester,gid,1,min(relay[2].max_output_tokens,MAX_PROACTIVE_OUTPUT_TOKENS),estimated_room_context_token_upper_bound(db,gid,relay[2].id,requester))
                    audit(db,requester,"ai.requested",relay[2],{"kind":"agent_relay","source_agent_id":aid})
                    audit(db,requester,"ai.proactive.requested",link,{"group_id":gid,"agent_id":relay[2].id,"kind":"agent_relay","source_agent_id":aid})
                    db.commit()
                    relay_key=f"{gid}:{relay[2].id}"
                    if relay_key not in running:
                        running_requesters[relay_key]=requester
                        running[relay_key]=asyncio.create_task(run_agent(gid,relay[2].id,reply.id,requester,"agent_relay"))
    except asyncio.CancelledError:
        _cancelled=True
        await hub.emit(gid,{"type":"agent.cancelled","agent_id":aid})
    except GenerationAuthorizationExpired:
        await hub.emit(gid,{"type":"agent.cancelled","agent_id":aid,"reason":"Authorization changed"})
    except Exception as e:
        safe=str(e) if isinstance(e,ProviderError) else "Agent generation failed"
        gen_log.warning("gen failed gid=%s aid=%s error_type=%s error=%s elapsed=%.1fs", gid, aid, type(e).__name__, safe, time.monotonic() - _t0)
        await hub.emit(gid,{"type":"agent.error","agent_id":aid,"error":safe})
    finally:
        running.pop(key,None); running_requesters.pop(key,None); await hub.emit(gid,{"type":"agent.stopped","agent_id":aid})
        if _cancelled:
            # Stop means stop: queued mentions for this agent are dropped
            # with the run the user just stopped.
            pending_mentions.pop(key,None)
        else:
            queued=pending_mentions.get(key)
            if queued:
                _next_mid,_next_requester=queued.pop(0)
                if not queued: pending_mentions.pop(key,None)
                # F-24: charge the AI budget before spawning the queued run,
                # using a fresh session (the generation session is closed).
                # On 429 the queued mention is dropped, never generated free.
                _charged=False
                with SessionLocal() as quota_db:
                    _next_agent=quota_db.get(Agent,aid)
                    if _next_agent is not None:
                        try:
                            enforce_ai_quota(quota_db,_next_requester,gid,1,_next_agent.max_output_tokens,estimated_room_context_token_upper_bound(quota_db,gid,aid,_next_requester))
                            _charged=True
                        except HTTPException:
                            gen_log.info("gen queued mention dropped budget exhausted gid=%s aid=%s", gid, aid)
                if _charged and key not in running:
                    running_requesters[key]=_next_requester
                    running[key]=asyncio.create_task(run_agent(gid,aid,_next_mid,_next_requester,"mention"))
@app.delete("/groups/{gid}/generations/{aid}")
async def cancel(gid,aid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid); task=running.get(f"{gid}:{aid}")
    if task and hasattr(task,"cancel"):task.cancel()
    # Always emit, even when no task is running: otherwise an orphaned
    # frontend run card (task already gone, no event ever sent) can never
    # be cleared by Stop. A duplicate emit for a live task is harmless.
    await hub.emit(gid,{"type":"agent.cancelled","agent_id":aid})
    return {"ok":True}
@app.post("/groups/{gid}/generations/{aid}/retry")
async def retry_generation(gid,aid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    # Re-run a failed generation WITHOUT posting a new user message.
    # Retry used to re-send "@Agent Please retry the last request." as a
    # fresh message, so every retry left a duplicate in the chat history
    # (round 9 round 6). The prompt is built from the last 20 messages
    # either way, so the anchor below only has to exist.
    require_member(db,u.id,gid)
    link=db.query(GroupAgent).filter_by(group_id=gid,agent_id=aid,active=True).first()
    a=db.get(Agent,aid)
    if not link or not a: raise HTTPException(404,"Agent is not in this room")
    key=f"{gid}:{aid}"
    if key in running: raise HTTPException(409,"Agent is already running")
    anchor=db.query(Message).filter_by(group_id=gid,sender_type="human").order_by(Message.created_at.desc()).first()
    if not anchor: raise HTTPException(422,"Nothing to retry yet")
    enforce_ai_quota(db,u.id,gid,1,a.max_output_tokens,estimated_room_context_token_upper_bound(db,gid,aid,u.id))
    audit(db,u.id,"ai.requested",a,{"kind":"agent_retry"})
    db.commit()
    running_requesters[key]=u.id
    running[key]=asyncio.create_task(run_agent(gid,aid,anchor.id,u.id,"mention"))
    return {"ok":True}

@app.post("/demo/bootstrap",status_code=201)
def demo_bootstrap(u:User=Depends(current_user),db:Session=Depends(get_db)):
    if not settings.demo_mode:
        raise HTTPException(404,"Demo mode is disabled")
    # F-25: bootstrap mints Agent/Group rows directly, so apply the same caps
    # as the normal creation paths plus a rate limit; otherwise delete-and-
    # re-bootstrap accumulates orphaned agents without bound.
    enforce_user_rate_limit(db,u.id,"demo-bootstrap",5,"Too many demo requests; try again later")
    if db.query(Agent).filter_by(owner_id=u.id).count()>=50: raise HTTPException(422,"Agent limit reached")
    if db.query(Group).join(Membership,Membership.group_id==Group.id).filter(Membership.user_id==u.id,Membership.active==True).count()>=50: raise HTTPException(422,"Room limit reached")
    existing=db.query(Group).join(Membership,Membership.group_id==Group.id).filter(Membership.user_id==u.id,Group.name=="Hearthroom Demo").first()
    if existing:return out(existing)
    g=Group(name="Hearthroom Demo",created_by=u.id); db.add(g); db.flush(); db.add(Membership(group_id=g.id,user_id=u.id,role="owner"))
    for name,role in (("Planner","Turns ideas into a simple plan"),("Critic","Checks the plan for missed details and different preferences")):
        provider,model=("mock","deterministic") if settings.environment.lower()=="test" else ("ollama","qwen3:1.7b")
        a=Agent(owner_id=u.id,name=name,provider=provider,model=model,role_description=role,system_instructions=f"You are {name}. {role}. Be concise."); db.add(a); db.flush(); db.add(GroupAgent(group_id=g.id,agent_id=a.id,can_read_group_memory=True))
    db.add(Memory(content="Plans should respect everyone's preferences. People make the final call.",owner_id=u.id,group_id=g.id,visibility="group"))
    d=Decision(group_id=g.id,title="Plan a small get-together",description="Choose a day, place, and one simple next step together.",creator_id=u.id,state="PROPOSED",approval_policy="all_humans"); db.add(d); db.flush(); db.add(DecisionHistory(decision_id=d.id,version=1,state=d.state,actor_id=u.id,detail={"demo":True})); db.add(ActionItem(group_id=g.id,decision_id=d.id,title="Suggest a day that works for everyone",owner_id=u.id,created_by=u.id)); db.add(Message(group_id=g.id,sender_type="human",sender_id=u.id,kind="system",content="Welcome! Try: @Planner help us make a simple plan, then ask @Critic what we may have missed.")); audit(db,u.id,"demo.created",g); db.commit(); return out(g)

@app.websocket("/ws/groups/{gid}")
async def ws(ws:WebSocket,gid:str):
    try:
        allowed={origin.strip() for origin in settings.cors_origins.split(",") if origin.strip()}
        origin=ws.headers.get("origin")
        if origin not in allowed:
            await ws.close(code=1008,reason="WebSocket origin denied")
            return
        with SessionLocal() as limit_db:
            require_limit(limit_db,f"websocket:{ws.client.host if ws.client else 'unknown'}",30,60,"Too many WebSocket connections")
            limit_db.commit()
        await ws.accept()
        # Authenticate in the first frame instead of putting a bearer token
        # in the URL, where reverse proxies and access logs can retain it.
        first_text=await asyncio.wait_for(ws.receive_text(),timeout=5)
        if len(first_text)>4096: raise HTTPException(413,"WebSocket authentication frame is too large")
        first = json.loads(first_text)
        token = first.get("token") if first.get("type") == "auth" else ws.cookies.get("cr_session")
        if not token:
            raise HTTPException(401, "WebSocket authentication required")
        p=decode_token(token)
        with SessionLocal() as db:
            u=db.get(User,p["sub"])
            if not u or u.token_version!=p.get("tv"): raise HTTPException(401)
            require_member(db,u.id,gid)
        if sum(1 for clients in hub.clients.values() for _,user_id in clients if user_id==u.id)>=5:
            await ws.close(code=1008,reason="Too many active connections")
            return
        await hub.connect(gid,ws,u.id)
        await ws.send_json({"type":"authenticated"})
        loop=asyncio.get_running_loop(); next_revalidation=loop.time()+60
        while True:
            try:
                value=await asyncio.wait_for(ws.receive_text(),timeout=max(.1,next_revalidation-loop.time()))
            except asyncio.TimeoutError:
                value=None
            if loop.time()>=next_revalidation:
                refreshed=decode_token(token)
                with SessionLocal() as db:
                    current=db.get(User,refreshed["sub"])
                    if not current or current.token_version!=refreshed.get("tv"): raise HTTPException(401)
                    require_member(db,current.id,gid)
                next_revalidation=loop.time()+60
            if value=="ping": await ws.send_json({"type":"pong"})
    except (WebSocketDisconnect,HTTPException,json.JSONDecodeError,asyncio.TimeoutError):
        hub.cleanup(gid,ws)
        # A dead network leaves the socket stuck at CLOSING (a close
        # frame was already sent), so ws.close() raises
        # WebSocketDisconnected — a RuntimeError, NOT a
        # WebSocketDisconnect — instead of closing quietly. Swallow
        # both, otherwise every offline disconnect logs an unhandled
        # exception (round 766 probe).
        if ws.client_state.name!="DISCONNECTED":
            try:
                await ws.close()
            except (WebSocketDisconnect, WebSocketDisconnected):
                pass

@app.post("/memories",status_code=201)
def add_memory(x:MemoryIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    enforce_user_rate_limit(db,u.id,"memory-write",30,"Too many memory changes; try again later")
    if x.visibility not in {"personal","group","agent_private"}: raise HTTPException(422,"Invalid visibility")
    if x.visibility=="group": require_member(db,u.id,x.group_id)
    if x.visibility=="agent_private":
        if not x.agent_id or not x.group_id: raise HTTPException(422,"agent_private memory requires agent_id and group_id")
        require_member(db,u.id,x.group_id)
        agent=db.get(Agent,x.agent_id)
        if not agent or agent.owner_id!=u.id: raise HTTPException(403,"Agent-private memory requires an agent you own")
        attached=db.query(GroupAgent).filter_by(group_id=x.group_id,agent_id=x.agent_id,active=True).first()
        if not attached: raise HTTPException(422,"Agent must be attached to the group")
    if x.visibility=="personal" and (x.group_id or x.agent_id):
        raise HTTPException(422,"Personal memory cannot reference a group or agent")
    if x.client_request_id:
        old=db.query(Memory).filter_by(owner_id=u.id,client_request_id=x.client_request_id).first()
        if old and not old.revoked:return out(old)
        if old and old.revoked:
            # The key's row was revoked: a replay must create a fresh live
            # memory, not return the dead row with 201 (the caller would
            # think the re-add succeeded while the memory stays revoked).
            # Free the idempotency key so the new row can reuse it.
            old.client_request_id=None; db.flush()
    m=Memory(content=x.content,owner_id=u.id,group_id=x.group_id,visibility=x.visibility,agent_id=x.agent_id,source_message_id=x.source_message_id,permissions=x.permissions,client_request_id=x.client_request_id,expires_at=x.expires_at); db.add(m); db.flush(); audit(db,u.id,"memory.created",m); db.commit(); return out(m)
@app.get("/memories")
def memories(group_id:str|None=None,u:User=Depends(current_user),db:Session=Depends(get_db)): return [out(x) for x in GroupState(db).visible_to_human(u.id,group_id)]
@app.patch("/memories/{mid}")
def edit_memory(mid,x:MemoryPatch,u:User=Depends(current_user),db:Session=Depends(get_db)):
    m=db.get(Memory,mid)
    if not m or m.owner_id!=u.id: raise HTTPException(404,"Memory not found")
    if x.content is not None:m.content=x.content
    if x.validity is not None:m.validity=x.validity
    if x.permissions is not None:m.permissions=x.permissions
    if "expires_at" in x.model_fields_set:m.expires_at=x.expires_at
    m.version+=1; audit(db,u.id,"memory.updated",m,{"version":m.version}); db.commit(); return out(m)
@app.delete("/memories/{mid}")
def revoke_memory(mid,u:User=Depends(current_user),db:Session=Depends(get_db)):
    m=db.get(Memory,mid)
    if not m or m.owner_id!=u.id: raise HTTPException(404,"Memory not found")
    m.revoked=True; m.version+=1; m.client_request_id=None; audit(db,u.id,"memory.revoked",m); db.commit(); return {"ok":True,"warning":"Revocation prevents future retrieval; it cannot recall data already sent externally."}

@app.post("/groups/{gid}/decisions",status_code=201)
def propose(gid,x:DecisionIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    if x.source_message_ids:
        messages=db.query(Message).filter(Message.id.in_(x.source_message_ids),Message.group_id==gid).count()
        if messages != len(set(x.source_message_ids)): raise HTTPException(422,"Every source message must belong to this group")
    d=Decision(group_id=gid,title=x.title,description=x.description,creator_id=u.id,approval_policy=x.approval_policy,source_message_ids=x.source_message_ids); db.add(d); db.flush(); db.add(DecisionHistory(decision_id=d.id,version=1,state=d.state,actor_id=u.id,detail={})); audit(db,u.id,"decision.proposed",d); db.commit(); return out(d)
@app.post("/decisions/{did}/approve")
def approve(did,x:ApprovalIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    d=db.get(Decision,did)
    if not d: raise HTTPException(404,"Decision not found")
    require_member(db,u.id,d.group_id)
    # A replaced plan stays replaced (round 1306): the UI
    # hides vote buttons once SUPERSEDED, but a member whose
    # context poll lagged still has them, and a late vote
    # must not resurrect the old plan beside its replacement.
    # APPROVED is not terminal here: a queued change of mind
    # landing after the approving vote still counts (round
    # 1221). Return the decision unchanged so the stale
    # panel simply refreshes to Replaced.
    if d.state=="SUPERSEDED": return out(d)
    a=db.query(Approval).filter_by(decision_id=did,user_id=u.id).first()
    if a:a.approved=x.approved
    else:db.add(Approval(decision_id=did,user_id=u.id,approved=x.approved))
    try: db.flush()
    except IntegrityError:
        # A concurrent identical request won the unique key race. Re-read and
        # apply the requested value; this makes approvals idempotent.
        db.rollback(); d=db.get(Decision,did); a=db.query(Approval).filter_by(decision_id=did,user_id=u.id).one(); a.approved=x.approved; db.flush()
    humans,approvals,_=active_decision_counts(db,d)
    d.state="APPROVED" if (d.approval_policy=="all_humans" and approvals>=humans) or (d.approval_policy=="majority" and approvals>humans/2) else "DISCUSSING"; d.version+=1; db.add(DecisionHistory(decision_id=d.id,version=d.version,state=d.state,actor_id=u.id,detail={"approved":x.approved})); audit(db,u.id,"decision.vote",d); db.commit(); return out(d)
@app.post("/decisions/{did}/supersede",status_code=201)
def supersede(did,x:SupersedeIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    old=db.get(Decision,did)
    if not old: raise HTTPException(404,"Decision not found")
    require_member(db,u.id,old.group_id)
    new=Decision(group_id=old.group_id,title=x.replacement_title,description=x.replacement_description,creator_id=u.id,approval_policy=old.approval_policy); db.add(new); db.flush(); old.state="SUPERSEDED"; old.superseded_by_id=new.id; old.version+=1; db.add_all([DecisionHistory(decision_id=old.id,version=old.version,state=old.state,actor_id=u.id,detail={"superseded_by":new.id}),DecisionHistory(decision_id=new.id,version=1,state=new.state,actor_id=u.id,detail={"replaces":old.id})]); audit(db,u.id,"decision.superseded",old); db.commit(); return out(new)
@app.post("/groups/{gid}/actions",status_code=201)
def action(gid,x:ActionIn,u:User=Depends(current_user),db:Session=Depends(get_db)):
    require_member(db,u.id,gid)
    if x.owner_id is not None:
        require_member(db,x.owner_id,gid)
    if x.decision_id is not None:
        decision=db.get(Decision,x.decision_id)
        if not decision or decision.group_id!=gid: raise HTTPException(422,"Decision does not belong to this group")
    a=ActionItem(group_id=gid,decision_id=x.decision_id,title=x.title,owner_id=x.owner_id,due_at=x.due_at,created_by=u.id); db.add(a); db.commit(); return out(a)
@app.patch("/actions/{aid}")
def action_update(aid,x:ActionPatch,u:User=Depends(current_user),db:Session=Depends(get_db)):
    a=db.get(ActionItem,aid)
    if not a:raise HTTPException(404)
    require_member(db,u.id,a.group_id)
    if x.status is not None:a.status=x.status
    if "owner_id" in x.model_fields_set:
        if x.owner_id is not None: require_member(db,x.owner_id,a.group_id)
        a.owner_id=x.owner_id
    db.commit(); return out(a)
