"""add in-app notifications
Revision ID: 0009
"""
from alembic import op
import sqlalchemy as sa

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade():
    bind=op.get_bind()
    if "notifications" not in sa.inspect(bind).get_table_names():
        op.create_table("notifications",sa.Column("id",sa.String(),primary_key=True),sa.Column("group_id",sa.String(),sa.ForeignKey("groups.id",ondelete="CASCADE"),nullable=False),sa.Column("user_id",sa.String(),sa.ForeignKey("users.id",ondelete="CASCADE"),nullable=False),sa.Column("message_id",sa.String(),sa.ForeignKey("messages.id",ondelete="CASCADE"),nullable=True),sa.Column("kind",sa.String(),nullable=False),sa.Column("preview",sa.String(length=500),nullable=False),sa.Column("read_at",sa.DateTime(timezone=True),nullable=True),sa.Column("created_at",sa.DateTime(timezone=True),nullable=False))
        op.create_index("ix_notifications_group_id","notifications",["group_id"])
        op.create_index("ix_notifications_user_id","notifications",["user_id"])
        op.create_index("ix_notifications_message_id","notifications",["message_id"])
        op.create_index("ix_notifications_created_at","notifications",["created_at"])


def downgrade():
    if "notifications" in sa.inspect(op.get_bind()).get_table_names(): op.drop_table("notifications")
