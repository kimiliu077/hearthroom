"""add message-level read receipts
Revision ID: 0010
"""
from alembic import op
import sqlalchemy as sa

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade():
    if "message_reads" not in sa.inspect(op.get_bind()).get_table_names():
        op.create_table("message_reads",sa.Column("id",sa.String(),primary_key=True),sa.Column("message_id",sa.String(),sa.ForeignKey("messages.id",ondelete="CASCADE"),nullable=False),sa.Column("user_id",sa.String(),sa.ForeignKey("users.id",ondelete="CASCADE"),nullable=False),sa.Column("read_at",sa.DateTime(timezone=True),nullable=False),sa.UniqueConstraint("message_id","user_id"))
        op.create_index("ix_message_reads_message_id","message_reads",["message_id"])
        op.create_index("ix_message_reads_user_id","message_reads",["user_id"])


def downgrade():
    if "message_reads" in sa.inspect(op.get_bind()).get_table_names(): op.drop_table("message_reads")
