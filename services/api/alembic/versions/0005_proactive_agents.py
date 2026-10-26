"""add guarded proactive agent participation settings
Revision ID: 0005
"""
from alembic import op
import sqlalchemy as sa

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    columns = {c["name"] for c in sa.inspect(bind).get_columns("group_agents")}
    additions = [
        ("proactive_enabled", sa.Boolean(), sa.false()),
        ("proactive_on_agent_messages", sa.Boolean(), sa.false()),
        ("proactive_cooldown_seconds", sa.Integer(), sa.text("300")),
        ("proactive_daily_limit", sa.Integer(), sa.text("10")),
        ("last_proactive_at", sa.DateTime(timezone=True), None),
    ]
    for name, column_type, default in additions:
        if name not in columns:
            op.add_column("group_agents", sa.Column(name, column_type, nullable=True, server_default=default))
    # Existing rows receive safe defaults.  Keep nullable only during the
    # migration so this also works on SQLite; the ORM supplies defaults for
    # newly-created links.
    group_agents = sa.table(
        "group_agents",
        sa.column("proactive_enabled", sa.Boolean()),
        sa.column("proactive_on_agent_messages", sa.Boolean()),
        sa.column("proactive_cooldown_seconds", sa.Integer()),
        sa.column("proactive_daily_limit", sa.Integer()),
    )
    op.execute(
        group_agents.update()
        .where(group_agents.c.proactive_enabled.is_(None))
        .values(proactive_enabled=False)
    )
    op.execute(
        group_agents.update()
        .where(group_agents.c.proactive_on_agent_messages.is_(None))
        .values(proactive_on_agent_messages=False)
    )
    op.execute("UPDATE group_agents SET proactive_cooldown_seconds = 300 WHERE proactive_cooldown_seconds IS NULL")
    op.execute("UPDATE group_agents SET proactive_daily_limit = 10 WHERE proactive_daily_limit IS NULL")


def downgrade():
    bind = op.get_bind()
    columns = {c["name"] for c in sa.inspect(bind).get_columns("group_agents")}
    for name in ("last_proactive_at", "proactive_daily_limit", "proactive_cooldown_seconds", "proactive_on_agent_messages", "proactive_enabled"):
        if name in columns:
            op.drop_column("group_agents", name)
