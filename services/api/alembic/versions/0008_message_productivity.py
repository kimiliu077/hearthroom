"""add message pins, saves, forwarding metadata, and edit history
Revision ID: 0008
"""
from alembic import op
import sqlalchemy as sa

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    columns = {c["name"] for c in sa.inspect(bind).get_columns("messages")}
    for name, column in (
        ("forwarded_from_id", sa.Column("forwarded_from_id", sa.String(), sa.ForeignKey("messages.id", ondelete="SET NULL"), nullable=True)),
        ("pinned_at", sa.Column("pinned_at", sa.DateTime(timezone=True), nullable=True)),
        ("pinned_by", sa.Column("pinned_by", sa.String(), nullable=True)),
        ("edited_at", sa.Column("edited_at", sa.DateTime(timezone=True), nullable=True)),
    ):
        if name not in columns:
            op.add_column("messages", column)
    if "forwarded_from_id" not in columns:
        op.create_index("ix_messages_forwarded_from_id", "messages", ["forwarded_from_id"])
    tables = sa.inspect(bind).get_table_names()
    if "saved_messages" not in tables:
        op.create_table("saved_messages", sa.Column("id",sa.String(),primary_key=True), sa.Column("message_id",sa.String(),sa.ForeignKey("messages.id",ondelete="CASCADE"),nullable=False), sa.Column("user_id",sa.String(),sa.ForeignKey("users.id",ondelete="CASCADE"),nullable=False), sa.Column("created_at",sa.DateTime(timezone=True),nullable=False), sa.UniqueConstraint("message_id","user_id"))
        op.create_index("ix_saved_messages_message_id", "saved_messages", ["message_id"])
        op.create_index("ix_saved_messages_user_id", "saved_messages", ["user_id"])
    if "message_edit_history" not in tables:
        op.create_table("message_edit_history", sa.Column("id",sa.String(),primary_key=True), sa.Column("message_id",sa.String(),sa.ForeignKey("messages.id",ondelete="CASCADE"),nullable=False), sa.Column("editor_id",sa.String(),sa.ForeignKey("users.id",ondelete="CASCADE"),nullable=False), sa.Column("content",sa.Text(),nullable=False), sa.Column("created_at",sa.DateTime(timezone=True),nullable=False))
        op.create_index("ix_message_edit_history_message_id", "message_edit_history", ["message_id"])


def downgrade():
    bind = op.get_bind(); tables = sa.inspect(bind).get_table_names()
    for table in ("message_edit_history", "saved_messages"):
        if table in tables: op.drop_table(table)
    columns = {c["name"] for c in sa.inspect(bind).get_columns("messages")}
    if "forwarded_from_id" in columns: op.drop_column("messages", "forwarded_from_id")
    if "pinned_at" in columns: op.drop_column("messages", "pinned_at")
    if "pinned_by" in columns: op.drop_column("messages", "pinned_by")
    if "edited_at" in columns: op.drop_column("messages", "edited_at")
