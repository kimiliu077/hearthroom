from datetime import datetime, timezone, timedelta
from pathlib import Path

from hearthroom.config import settings
from hearthroom.db import SessionLocal
from hearthroom.models import (
    AIUsageBucket,
    AccountToken,
    Attachment,
    ChatGPTOAuthImport,
    DirectMessage,
    Group,
    Message,
    Memory,
    RateLimitBucket,
    RegistrationInvite,
    SecurityEvent,
)

with SessionLocal() as db:
    removed=0
    for group in db.query(Group).filter(Group.retention_days.is_not(None)).all():
        cutoff=datetime.now(timezone.utc)-timedelta(days=group.retention_days)
        messages=db.query(Message).filter(Message.group_id==group.id,Message.created_at<cutoff).all()
        attachment_ids={message.attachment_id for message in messages if message.attachment_id}
        for message in messages:
            # F-17: a Remember copy is a verbatim derived copy of the source
            # message; it must expire with the message, not outlive retention.
            db.query(Memory).filter(Memory.source_message_id == message.id).delete(synchronize_session=False)
            db.delete(message); removed+=1
        db.flush()
        for attachment_id in attachment_ids:
            attachment=db.get(Attachment,attachment_id)
            if attachment and not db.query(Message).filter_by(attachment_id=attachment_id).first():
                (Path(settings.uploads_dir)/attachment.stored_name).unlink(missing_ok=True)
                db.delete(attachment)
    now=datetime.now(timezone.utc)
    db.query(RateLimitBucket).filter(RateLimitBucket.expires_at<now).delete(synchronize_session=False)
    db.query(RegistrationInvite).filter(RegistrationInvite.expires_at<now).delete(synchronize_session=False)
    db.query(AccountToken).filter(AccountToken.expires_at<now).delete(synchronize_session=False)
    db.query(ChatGPTOAuthImport).filter(ChatGPTOAuthImport.expires_at<now).delete(synchronize_session=False)
    db.query(SecurityEvent).filter(SecurityEvent.created_at<now-timedelta(days=180)).delete(synchronize_session=False)
    usage_cutoff=(now-timedelta(days=90)).date().isoformat()
    db.query(AIUsageBucket).filter(AIUsageBucket.day<usage_cutoff).delete(synchronize_session=False)
    orphan_cutoff=now-timedelta(days=1)
    for attachment in db.query(Attachment).filter(Attachment.created_at<orphan_cutoff).all():
        if not db.query(Message).filter_by(attachment_id=attachment.id).first() and not db.query(DirectMessage).filter_by(attachment_id=attachment.id).first():
            (Path(settings.uploads_dir)/attachment.stored_name).unlink(missing_ok=True)
            db.delete(attachment)
    db.commit()
print(f"Applied room retention policies; removed {removed} messages")
