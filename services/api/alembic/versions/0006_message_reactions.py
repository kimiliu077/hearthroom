"""add lightweight message reactions
Revision ID: 0006
"""
from alembic import op
import sqlalchemy as sa

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    if "reactions" not in sa.inspect(bind).get_table_names():
        op.create_table(
            "reactions",
            sa.Column("id", sa.String(), primary_key=True),
            sa.Column("message_id", sa.String(), sa.ForeignKey("messages.id", ondelete="CASCADE"), nullable=False),
            sa.Column("user_id", sa.String(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("emoji", sa.String(length=16), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("message_id", "user_id", "emoji"),
        )
        op.create_index("ix_reactions_message_id", "reactions", ["message_id"])
        op.create_index("ix_reactions_user_id", "reactions", ["user_id"])


def downgrade():
    if "reactions" in sa.inspect(op.get_bind()).get_table_names():
        op.drop_table("reactions")
