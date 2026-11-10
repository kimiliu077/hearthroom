"""Optional end time for family events.

Revision ID: 0016
"""
from alembic import op
import sqlalchemy as sa

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None

def upgrade():
    columns={column["name"] for column in sa.inspect(op.get_bind()).get_columns("family_events")}
    if "ends_at" not in columns:
        op.add_column("family_events",sa.Column("ends_at",sa.DateTime(timezone=True),nullable=True))

def downgrade():
    columns={column["name"] for column in sa.inspect(op.get_bind()).get_columns("family_events")}
    if "ends_at" in columns:
        op.drop_column("family_events","ends_at")
