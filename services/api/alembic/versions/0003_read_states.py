"""add persistent room read states
Revision ID: 0003
"""
from alembic import op
import sqlalchemy as sa

revision="0003"
down_revision="0002"
branch_labels=None
depends_on=None

def upgrade():
    bind=op.get_bind()
    if "group_read_states" in sa.inspect(bind).get_table_names(): return
    op.create_table(
        "group_read_states",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("group_id", sa.String(), sa.ForeignKey("groups.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.String(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("last_read_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("group_id", "user_id"),
    )
    op.create_index("ix_group_read_states_group_id", "group_read_states", ["group_id"])
    op.create_index("ix_group_read_states_user_id", "group_read_states", ["user_id"])

def downgrade():
    bind=op.get_bind()
    if "group_read_states" in sa.inspect(bind).get_table_names(): op.drop_table("group_read_states")
