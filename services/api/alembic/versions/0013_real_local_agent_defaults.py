"""replace retired public agent modes with the local Qwen default

Revision ID: 0013
"""
from alembic import op
import sqlalchemy as sa

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade():
    agents = sa.table(
        "agents",
        sa.column("provider", sa.String()),
        sa.column("model", sa.String()),
        sa.column("encrypted_api_key", sa.Text()),
    )
    op.execute(
        agents.update()
        .where(agents.c.provider.in_(["mock", "commonroom_hosted"]))
        .values(provider="ollama", model="qwen3:1.7b", encrypted_api_key=None)
    )


def downgrade():
    # The previous provider cannot be reconstructed after normalization.
    pass
