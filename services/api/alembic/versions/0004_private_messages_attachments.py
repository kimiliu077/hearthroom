"""add private messages and file attachments
Revision ID: 0004
"""
from alembic import op
import sqlalchemy as sa

revision="0004"
down_revision="0003"
branch_labels=None
depends_on=None

def upgrade():
    bind=op.get_bind()
    tables=sa.inspect(bind).get_table_names()
    if "attachments" not in tables:
        op.create_table(
            "attachments",
            sa.Column("id",sa.String(),primary_key=True),
            sa.Column("original_name",sa.String(),nullable=False),
            sa.Column("stored_name",sa.String(),nullable=False,unique=True),
            sa.Column("content_type",sa.String(),nullable=False),
            sa.Column("size",sa.Integer(),nullable=False),
            sa.Column("uploaded_by",sa.String(),sa.ForeignKey("users.id",ondelete="CASCADE"),nullable=False),
            sa.Column("group_id",sa.String(),sa.ForeignKey("groups.id",ondelete="CASCADE"),nullable=True),
            sa.Column("thread_id",sa.String(),nullable=True),
            sa.Column("created_at",sa.DateTime(timezone=True),nullable=False),
        )
        op.create_index("ix_attachments_uploaded_by","attachments",["uploaded_by"])
        op.create_index("ix_attachments_group_id","attachments",["group_id"])
        op.create_index("ix_attachments_thread_id","attachments",["thread_id"])
    if "direct_threads" not in tables:
        op.create_table(
            "direct_threads",
            sa.Column("id",sa.String(),primary_key=True),
            sa.Column("user_a_id",sa.String(),sa.ForeignKey("users.id",ondelete="CASCADE"),nullable=False),
            sa.Column("user_b_id",sa.String(),sa.ForeignKey("users.id",ondelete="CASCADE"),nullable=False),
            sa.Column("created_at",sa.DateTime(timezone=True),nullable=False),
        )
        op.create_index("ix_direct_threads_user_a_id","direct_threads",["user_a_id"])
        op.create_index("ix_direct_threads_user_b_id","direct_threads",["user_b_id"])
    if "direct_messages" not in tables:
        op.create_table(
            "direct_messages",
            sa.Column("id",sa.String(),primary_key=True),
            sa.Column("thread_id",sa.String(),sa.ForeignKey("direct_threads.id",ondelete="CASCADE"),nullable=False),
            sa.Column("sender_id",sa.String(),sa.ForeignKey("users.id",ondelete="CASCADE"),nullable=False),
            sa.Column("content",sa.Text(),nullable=False),
            sa.Column("attachment_id",sa.String(),nullable=True),
            sa.Column("client_request_id",sa.String(),nullable=True),
            sa.Column("created_at",sa.DateTime(timezone=True),nullable=False),
        )
        op.create_index("ix_direct_messages_thread_id","direct_messages",["thread_id"])
        op.create_index("ix_direct_messages_sender_id","direct_messages",["sender_id"])
        op.create_index("ix_direct_messages_created_at","direct_messages",["created_at"])
    columns={c["name"] for c in sa.inspect(bind).get_columns("messages")}
    if "attachment_id" not in columns: op.add_column("messages",sa.Column("attachment_id",sa.String(),nullable=True))

def downgrade():
    bind=op.get_bind(); tables=sa.inspect(bind).get_table_names()
    if "messages" in tables and "attachment_id" in {c["name"] for c in sa.inspect(bind).get_columns("messages")}: op.drop_column("messages","attachment_id")
    if "direct_messages" in tables: op.drop_table("direct_messages")
    if "direct_threads" in tables: op.drop_table("direct_threads")
    if "attachments" in tables: op.drop_table("attachments")
