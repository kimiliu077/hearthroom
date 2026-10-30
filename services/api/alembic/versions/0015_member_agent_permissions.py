"""Room-level permission for member-owned agents.

Revision ID: 0015
"""
from alembic import op
import sqlalchemy as sa

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None

def upgrade():
    columns={column["name"] for column in sa.inspect(op.get_bind()).get_columns("groups")}
    if "members_can_add_agents" not in columns:
        op.add_column("groups",sa.Column("members_can_add_agents",sa.Boolean(),nullable=False,server_default=sa.false()))

def downgrade():
    columns={column["name"] for column in sa.inspect(op.get_bind()).get_columns("groups")}
    if "members_can_add_agents" in columns:
        op.drop_column("groups","members_can_add_agents")
