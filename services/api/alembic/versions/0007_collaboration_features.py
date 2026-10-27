"""add threads, events, notification preferences, feedback, and shares
Revision ID: 0007
"""
from alembic import op
import sqlalchemy as sa

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    message_columns = {c["name"] for c in sa.inspect(bind).get_columns("messages")}
    if "reply_to_id" not in message_columns:
        # Batch mode keeps fresh SQLite development/test databases compatible
        # while remaining a normal ALTER TABLE operation on PostgreSQL.
        with op.batch_alter_table("messages") as batch:
            batch.add_column(sa.Column("reply_to_id", sa.String(), nullable=True))
            batch.create_foreign_key("fk_messages_reply_to_id_messages", "messages", ["reply_to_id"], ["id"], ondelete="SET NULL")
            batch.create_index("ix_messages_reply_to_id", ["reply_to_id"])
    tables = sa.inspect(bind).get_table_names()
    if "family_events" not in tables:
        op.create_table("family_events", sa.Column("id",sa.String(),primary_key=True),sa.Column("group_id",sa.String(),sa.ForeignKey("groups.id",ondelete="CASCADE"),nullable=False),sa.Column("title",sa.String(),nullable=False),sa.Column("starts_at",sa.DateTime(timezone=True),nullable=False),sa.Column("location",sa.String(),nullable=True),sa.Column("reminder_minutes",sa.Integer(),nullable=False,server_default="60"),sa.Column("created_by",sa.String(),sa.ForeignKey("users.id"),nullable=False),sa.Column("created_at",sa.DateTime(timezone=True),nullable=False))
        op.create_index("ix_family_events_group_id","family_events",["group_id"])
    if "notification_preferences" not in tables:
        op.create_table("notification_preferences",sa.Column("id",sa.String(),primary_key=True),sa.Column("group_id",sa.String(),sa.ForeignKey("groups.id",ondelete="CASCADE"),nullable=False),sa.Column("user_id",sa.String(),sa.ForeignKey("users.id",ondelete="CASCADE"),nullable=False),sa.Column("notify_messages",sa.Boolean(),nullable=False,server_default=sa.true()),sa.Column("notify_mentions",sa.Boolean(),nullable=False,server_default=sa.true()),sa.Column("quiet_hours",sa.JSON(),nullable=False),sa.UniqueConstraint("group_id","user_id"))
    if "agent_feedback" not in tables:
        op.create_table("agent_feedback",sa.Column("id",sa.String(),primary_key=True),sa.Column("message_id",sa.String(),sa.ForeignKey("messages.id",ondelete="CASCADE"),nullable=False),sa.Column("user_id",sa.String(),sa.ForeignKey("users.id",ondelete="CASCADE"),nullable=False),sa.Column("rating",sa.Integer(),nullable=False),sa.Column("note",sa.String(length=500),nullable=True),sa.Column("created_at",sa.DateTime(timezone=True),nullable=False),sa.UniqueConstraint("message_id","user_id"))
    if "share_links" not in tables:
        op.create_table("share_links",sa.Column("id",sa.String(),primary_key=True),sa.Column("message_id",sa.String(),sa.ForeignKey("messages.id",ondelete="CASCADE"),nullable=False),sa.Column("created_by",sa.String(),sa.ForeignKey("users.id",ondelete="CASCADE"),nullable=False),sa.Column("token_hash",sa.String(),nullable=False,unique=True),sa.Column("expires_at",sa.DateTime(timezone=True),nullable=False),sa.Column("revoked",sa.Boolean(),nullable=False,server_default=sa.false()),sa.Column("created_at",sa.DateTime(timezone=True),nullable=False))
        op.create_index("ix_share_links_message_id","share_links",["message_id"])
        op.create_index("ix_share_links_created_by","share_links",["created_by"])


def downgrade():
    bind=op.get_bind(); tables=sa.inspect(bind).get_table_names()
    for table in ("share_links","agent_feedback","notification_preferences","family_events"):
        if table in tables: op.drop_table(table)
    if "reply_to_id" in {c["name"] for c in sa.inspect(bind).get_columns("messages")}:
        with op.batch_alter_table("messages") as batch:
            batch.drop_index("ix_messages_reply_to_id")
            batch.drop_constraint("fk_messages_reply_to_id_messages",type_="foreignkey")
            batch.drop_column("reply_to_id")
