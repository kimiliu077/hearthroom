from datetime import datetime
from typing import Annotated
from pydantic import BaseModel, ConfigDict, EmailStr, Field, model_validator
ShortId = Annotated[str, Field(min_length=1,max_length=160)]
PollLabel = Annotated[str, Field(min_length=1,max_length=160)]
class Register(BaseModel): email:EmailStr; display_name:str=Field(min_length=1,max_length=80); password:str=Field(min_length=7,max_length=128); invite_token:str|None=Field(default=None,max_length=256); accept_terms:bool
class DisplayNamePatch(BaseModel): display_name:str=Field(min_length=1,max_length=80)
class Login(BaseModel): email:EmailStr; password:str
class EmailRequest(BaseModel): email:EmailStr
class TokenConfirm(BaseModel): token:str=Field(min_length=32,max_length=256)
class PasswordReset(BaseModel): token:str=Field(min_length=32,max_length=256); password:str=Field(min_length=7,max_length=128)
class DeleteAccount(BaseModel): password:str=Field(min_length=1,max_length=128)
class GroupIn(BaseModel): name:str=Field(min_length=1,max_length=100)
class GroupNamePatch(BaseModel): name:str=Field(min_length=1,max_length=100)
class GroupTransferIn(BaseModel): user_id:str=Field(min_length=1)
class GroupRetentionPatch(BaseModel): retention_days:int|None=Field(default=None,ge=30,le=3650)
class GroupAgentPermissionPatch(BaseModel): members_can_add_agents:bool
class InviteIn(BaseModel): email:EmailStr
class InviteAccept(BaseModel): invite_token:str=Field(min_length=20,max_length=256)
class RolePatch(BaseModel): role:str=Field(pattern="^(member|caregiver)$")
class AgentIn(BaseModel): name:str=Field(min_length=1,max_length=80); provider:str=Field(default="ollama",max_length=40); model:str=Field(default="qwen3:1.7b",max_length=160); role_description:str=Field(default="Collaborator",max_length=500); system_instructions:str=Field(default="Be helpful and concise.",max_length=12000); max_output_tokens:int=Field(default=512,ge=32,le=4096); temperature:float=Field(default=0.2,ge=0,le=2); api_key:str|None=Field(default=None,max_length=4096)
class AgentPatch(BaseModel):
    # Reject unknown fields instead of dropping them silently: PATCH with
    # e.g. {"provider": "gemini"} used to return 200 while leaving the
    # provider unchanged (and applying the model), building an
    # ollama-agent-with-a-gemini-model state. Provider switching is not a
    # supported PATCH operation; callers get a 422, not a half-applied 200.
    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(default=None, min_length=1, max_length=80); model: str | None = Field(default=None, max_length=160); role_description: str | None = Field(default=None, max_length=500); system_instructions: str | None = Field(default=None, max_length=12000); max_output_tokens: int | None = Field(default=None, ge=32, le=4096); temperature: float | None = Field(default=None, ge=0, le=2); api_key: str | None = Field(default=None, max_length=4096)
class ChatGPTCredentialImport(BaseModel):
    import_code:str=Field(min_length=32,max_length=256)
    client_id:str=Field(min_length=1,max_length=512)
    access_token:str=Field(min_length=20,max_length=20000)
    refresh_token:str=Field(min_length=20,max_length=20000)
    id_token:str=Field(min_length=20,max_length=20000)
    scopes:list[str]=Field(default_factory=list,max_length=50)
    expires_in:int=Field(ge=1,le=86400)
    earliest_refresh_at:datetime|None=None
    nonce:str=Field(min_length=16,max_length=256)
class ChatGPTBootstrap(BaseModel): import_code:str=Field(min_length=32,max_length=256)
class AttachAgent(BaseModel):
    agent_id:ShortId
    can_read_group_memory:bool=True
    proactive_enabled:bool=False
    proactive_on_agent_messages:bool=False
    proactive_cooldown_seconds:int=Field(default=300,ge=30,le=86400)
    proactive_daily_limit:int=Field(default=10,ge=0,le=100)
class CreateAttachedAgent(AgentIn):
    can_read_group_memory:bool=True
    proactive_enabled:bool=False
    proactive_on_agent_messages:bool=False
    proactive_cooldown_seconds:int=Field(default=300,ge=30,le=86400)
    proactive_daily_limit:int=Field(default=10,ge=0,le=100)
class MessageIn(BaseModel): content:str=Field(min_length=1,max_length=20000); client_request_id:str|None=Field(default=None,max_length=160); attachment_id:str|None=Field(default=None,max_length=160); reply_to_id:str|None=Field(default=None,max_length=160)
class MessagePatch(BaseModel): content:str=Field(min_length=1,max_length=20000)
class ForwardIn(BaseModel): content_prefix:str|None=Field(default=None,max_length=240)
class MessageReadIn(BaseModel): message_ids:list[ShortId]=Field(min_length=1,max_length=100)
class RememberIn(BaseModel): visibility:str="group"
class ReactionIn(BaseModel): emoji:str=Field(min_length=1,max_length=16)
class EventIn(BaseModel): title:str=Field(min_length=1,max_length=160); starts_at:datetime; ends_at:datetime|None=Field(default=None); location:str|None=Field(default=None,max_length=240); reminder_minutes:int=Field(default=60,ge=0,le=10080)
class EventPatch(BaseModel): title:str|None=Field(default=None,min_length=1,max_length=160); starts_at:datetime|None=None; ends_at:datetime|None=Field(default=None); location:str|None=Field(default=None,max_length=240); reminder_minutes:int|None=Field(default=None,ge=0,le=10080)
class QuietHours(BaseModel):
    start:str=Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    end:str=Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")

    @model_validator(mode="after")
    def reject_empty_window(self):
        if self.start == self.end:
            raise ValueError("Quiet hours start and end must differ")
        return self

class NotificationPatch(BaseModel):
    notify_messages:bool=True
    notify_mentions:bool=True
    quiet_hours:QuietHours|None=None
class FeedbackIn(BaseModel): rating:int=Field(ge=1,le=5); note:str|None=Field(default=None,max_length=500)
class ShareLinkIn(BaseModel): expires_hours:int=Field(default=72,ge=1,le=720)
class MemoryIn(BaseModel): content:str=Field(min_length=1,max_length=20000); visibility:str=Field(max_length=32); group_id:str|None=Field(default=None,max_length=160); agent_id:str|None=Field(default=None,max_length=160); source_message_id:str|None=Field(default=None,max_length=160); permissions:dict=Field(default_factory=dict,max_length=50); client_request_id:str|None=Field(default=None,max_length=160); expires_at:datetime|None=Field(default=None)
class MemoryPatch(BaseModel): content:str|None=Field(default=None,min_length=1,max_length=20000); validity:str|None=Field(default=None,max_length=32); permissions:dict|None=Field(default=None,max_length=50); expires_at:datetime|None=Field(default=None)
class DecisionIn(BaseModel): title:str=Field(min_length=1,max_length=240); description:str=Field(max_length=20000); approval_policy:str=Field(default="all_humans",pattern="^(all_humans|majority)$"); source_message_ids:list[ShortId]=Field(default_factory=list,max_length=100)
class ApprovalIn(BaseModel): approved:bool=True
class SupersedeIn(BaseModel): replacement_title:str=Field(min_length=1,max_length=240); replacement_description:str=Field(max_length=20000)
class ActionIn(BaseModel): title:str=Field(min_length=1,max_length=240); owner_id:str|None=None; due_at:datetime|None=None; decision_id:str|None=None
class ActionPatch(BaseModel): status:str|None=Field(default=None,pattern="^(OPEN|IN_PROGRESS|DONE|CANCELLED)$"); owner_id:str|None=None
class PollIn(BaseModel): question:str=Field(min_length=1,max_length=240); options:list[PollLabel]=Field(min_length=2,max_length=10); allow_multiple:bool=False
class PollVoteIn(BaseModel): option_ids:list[ShortId]=Field(min_length=1,max_length=10)
class DirectThreadIn(BaseModel): user_id:ShortId
class DirectMessageIn(BaseModel): content:str=Field(min_length=1,max_length=20000); attachment_id:str|None=Field(default=None,max_length=160); client_request_id:str|None=Field(default=None,max_length=160)
class TranslationIn(BaseModel): text:str=Field(min_length=1,max_length=20000); target_language:str=Field(min_length=2,max_length=40); agent_id:str|None=Field(default=None,max_length=160)
