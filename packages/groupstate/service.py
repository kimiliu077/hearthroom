from datetime import datetime, timezone
from fastapi import HTTPException
from sqlalchemy.orm import Session
from commonroom.models import Memory, Membership, GroupAgent

class GroupState:
    """Authorization boundary for every memory retrieval."""
    def __init__(self,db:Session): self.db=db
    def visible_to_human(self,user_id:str,group_id:str|None=None):
        q=self.db.query(Memory).filter(Memory.revoked==False,Memory.validity=="current")
        if group_id:
            active=self.db.query(Membership).filter_by(user_id=user_id,group_id=group_id,active=True).first()
            if not active: raise HTTPException(403,"Group access denied")
            q=q.filter(((Memory.visibility=="group")&(Memory.group_id==group_id))|((Memory.visibility=="personal")&(Memory.owner_id==user_id)))
        else: q=q.filter(Memory.visibility=="personal",Memory.owner_id==user_id)
        return self._unexpired(q).all()
    def visible_to_agent(self,agent_id:str,group_id:str,requester_id:str):
        grant=self.db.query(GroupAgent).filter_by(agent_id=agent_id,group_id=group_id,active=True).first()
        if not grant: raise HTTPException(403,"Agent memory access denied")
        # A helper whose room-memory permission is switched off still
        # runs; it simply sees no memories. Only a missing grant (the
        # helper is not attached to the room) denies the run — before
        # this, turning the toggle off made every @ reply fail with a
        # 403 banner instead of running memory-free (round 9 round 8).
        if not grant.can_read_group_memory: return []
        q=self.db.query(Memory).filter(Memory.revoked==False,Memory.validity=="current").filter(((Memory.visibility=="group")&(Memory.group_id==group_id))|((Memory.visibility=="agent_private")&(Memory.agent_id==agent_id)&(Memory.group_id==group_id)&(Memory.owner_id==requester_id)))
        rows=self._unexpired(q).order_by(Memory.updated_at.desc()).limit(20).all()
        bounded=[]; characters=0
        for row in rows:
            if characters+len(row.content)>20000: continue
            bounded.append(row); characters+=len(row.content)
        return bounded
    def _unexpired(self,q): return q.filter((Memory.expires_at==None)|(Memory.expires_at>datetime.now(timezone.utc)))
