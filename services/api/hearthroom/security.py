from datetime import datetime, timedelta, timezone
import base64, hashlib, jwt
from cryptography.fernet import Fernet
from pwdlib import PasswordHash
from fastapi import Depends, HTTPException, WebSocket, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session
from .config import settings
from .db import get_db
from .models import User, Membership

ph=PasswordHash.recommended(); bearer=HTTPBearer(auto_error=False)
def hash_password(v): return ph.hash(v)
def verify_password(v,h): return ph.verify(v,h)
# Audit batch A: login verifies against this dummy hash when the email
# has no account, so unknown-email and wrong-password logins cost the
# same argon2 work and response timing cannot enumerate accounts. The
# plaintext was random and discarded; this hash matches nothing.
DUMMY_PASSWORD_HASH="$argon2id$v=19$m=65536,t=3,p=4$e6Ajmshe4bK6NCCgV4s9ng$gEdat0gfvPe5SowSJOak3vN5kmlJxmiV7uAURBAmlO4"
def token_for(u): return jwt.encode({"sub":u.id,"tv":u.token_version,"exp":datetime.now(timezone.utc)+timedelta(hours=12)},settings.jwt_secret,algorithm="HS256")
def decode_token(t):
    try: return jwt.decode(t,settings.jwt_secret,algorithms=["HS256"])
    except jwt.PyJWTError: raise HTTPException(401,"Invalid or expired token")
def current_user(c:HTTPAuthorizationCredentials|None=Depends(bearer),request:Request=None,db:Session=Depends(get_db)):
    token = c.credentials if c else (request.cookies.get("cr_session") if request else None)
    if not token: raise HTTPException(401,"Authentication required")
    p=decode_token(token); u=db.get(User,p["sub"])
    if not u or u.token_version!=p.get("tv"): raise HTTPException(401,"Session revoked")
    return u
def require_member(db,user_id,group_id):
    m=db.query(Membership).filter_by(group_id=group_id,user_id=user_id,active=True).first()
    if not m: raise HTTPException(403,"Active group membership required")
    return m
def cipher():
    raw=settings.credential_key or settings.jwt_secret
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(raw.encode()).digest()))
