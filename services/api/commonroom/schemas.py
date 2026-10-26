from datetime import datetime
from pydantic import BaseModel, EmailStr, Field
class Register(BaseModel): email:EmailStr; display_name:str=Field(min_length=1,max_length=80); password:str=Field(min_length=10,max_length=128)
class Login(BaseModel): email:EmailStr; password:str
class DeleteAccount(BaseModel): password:str=Field(min_length=1,max_length=128)
class GroupIn(BaseModel): name:str=Field(min_length=1,max_length=100)
class InviteIn(BaseModel): email:EmailStr
class RolePatch(BaseModel): role:str=Field(pattern="^(member|caregiver)$")
class AgentIn(BaseModel): name:str; provider:str="mock"; model:str="deterministic"; role_description:str="Collaborator"; system_instructions:str="Be helpful and concise."; max_output_tokens:int=512; temperature:float=0.2; api_key:str|None=None
class AgentPatch(BaseModel): name:str|None=None; role_description:str|None=None; system_instructions:str|None=None; max_output_tokens:int|None=None; temperature:float|None=None; api_key:str|None=None
class AttachAgent(BaseModel):
    agent_id:str
    can_read_group_memory:bool=True
    proactive_enabled:bool=False
    proactive_on_agent_messages:bool=False
    proactive_cooldown_seconds:int=Field(default=300,ge=30,le=86400)
    proactive_daily_limit:int=Field(default=10,ge=0,le=100)
class MessageIn(BaseModel): content:str=Field(min_length=1,max_length=20000); client_request_id:str|None=None; attachment_id:str|None=None; reply_to_id:str|None=None
class MessagePatch(BaseModel): content:str=Field(min_length=1,max_length=20000)
class ForwardIn(BaseModel): content_prefix:str|None=Field(default=None,max_length=240)
class MessageReadIn(BaseModel): message_ids:list[str]=Field(min_length=1,max_length=100)
class RememberIn(BaseModel): visibility:str="group"
class ReactionIn(BaseModel): emoji:str=Field(min_length=1,max_length=16)
class EventIn(BaseModel): title:str=Field(min_length=1,max_length=160); starts_at:datetime; location:str|None=Field(default=None,max_length=240); reminder_minutes:int=Field(default=60,ge=0,le=10080)
class NotificationPatch(BaseModel): notify_messages:bool=True; notify_mentions:bool=True; quiet_hours:dict={}
class FeedbackIn(BaseModel): rating:int=Field(ge=1,le=5); note:str|None=Field(default=None,max_length=500)
class ShareLinkIn(BaseModel): expires_hours:int=Field(default=72,ge=1,le=720)
class MemoryIn(BaseModel): content:str=Field(min_length=1); visibility:str; group_id:str|None=None; agent_id:str|None=None; source_message_id:str|None=None; permissions:dict={}; client_request_id:str|None=None
class MemoryPatch(BaseModel): content:str|None=None; validity:str|None=None; permissions:dict|None=None
class DecisionIn(BaseModel): title:str; description:str; approval_policy:str="all_humans"; source_message_ids:list[str]=[]
class ApprovalIn(BaseModel): approved:bool=True
class SupersedeIn(BaseModel): replacement_title:str; replacement_description:str
class ActionIn(BaseModel): title:str; owner_id:str|None=None; due_at:datetime|None=None; decision_id:str|None=None
class ActionPatch(BaseModel): status:str
class PollIn(BaseModel): question:str=Field(min_length=1,max_length=240); options:list[str]=Field(min_length=2,max_length=10); allow_multiple:bool=False
class PollVoteIn(BaseModel): option_ids:list[str]=Field(min_length=1,max_length=10)
class DirectThreadIn(BaseModel): user_id:str
class DirectMessageIn(BaseModel): content:str=Field(min_length=1,max_length=20000); attachment_id:str|None=None; client_request_id:str|None=None
class TranslationIn(BaseModel): text:str=Field(min_length=1,max_length=20000); target_language:str=Field(min_length=2,max_length=40); agent_id:str|None=None
