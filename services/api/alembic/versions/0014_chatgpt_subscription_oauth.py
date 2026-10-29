"""ChatGPT Subscription OAuth credentials.

Revision ID: 0014
"""
from alembic import op
import sqlalchemy as sa

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None

def upgrade():
    names=set(sa.inspect(op.get_bind()).get_table_names())
    if "chatgpt_connections" not in names:
        op.create_table("chatgpt_connections",
        sa.Column("id",sa.String(),primary_key=True), sa.Column("user_id",sa.String(),sa.ForeignKey("users.id",ondelete="CASCADE"),nullable=False,unique=True),
        sa.Column("client_id",sa.String(512),nullable=False), sa.Column("host_id",sa.String(160),nullable=False),
        sa.Column("encrypted_access_token",sa.Text()), sa.Column("encrypted_refresh_token",sa.Text()), sa.Column("encrypted_id_token",sa.Text()),
        sa.Column("encrypted_identity_subject",sa.Text(),nullable=False), sa.Column("identity_subject_hash",sa.String(64),nullable=False), sa.Column("encrypted_account_email",sa.Text()),
        sa.Column("scopes",sa.JSON(),nullable=False), sa.Column("expires_at",sa.DateTime(timezone=True)), sa.Column("earliest_refresh_at",sa.DateTime(timezone=True)),
        sa.Column("status",sa.String(32),nullable=False), sa.Column("last_error_code",sa.String(160)),
            sa.Column("created_at",sa.DateTime(timezone=True),nullable=False), sa.Column("updated_at",sa.DateTime(timezone=True),nullable=False))
        op.create_index("ix_chatgpt_connections_user_id","chatgpt_connections",["user_id"],unique=True)
        op.create_index("ix_chatgpt_connections_identity_subject_hash","chatgpt_connections",["identity_subject_hash"])
        op.create_index("ix_chatgpt_connections_status","chatgpt_connections",["status"])
    if "chatgpt_oauth_imports" not in names:
        op.create_table("chatgpt_oauth_imports",
        sa.Column("id",sa.String(),primary_key=True), sa.Column("user_id",sa.String(),sa.ForeignKey("users.id",ondelete="CASCADE"),nullable=False),
            sa.Column("token_hash",sa.String(64),nullable=False,unique=True), sa.Column("encrypted_nonce",sa.Text(),nullable=False), sa.Column("expires_at",sa.DateTime(timezone=True),nullable=False), sa.Column("used_at",sa.DateTime(timezone=True)), sa.Column("created_at",sa.DateTime(timezone=True),nullable=False))
        op.create_index("ix_chatgpt_oauth_imports_user_id","chatgpt_oauth_imports",["user_id"])
        op.create_index("ix_chatgpt_oauth_imports_token_hash","chatgpt_oauth_imports",["token_hash"],unique=True)
        op.create_index("ix_chatgpt_oauth_imports_expires_at","chatgpt_oauth_imports",["expires_at"])

def downgrade():
    names=set(sa.inspect(op.get_bind()).get_table_names())
    if "chatgpt_oauth_imports" in names: op.drop_table("chatgpt_oauth_imports")
    if "chatgpt_connections" in names: op.drop_table("chatgpt_connections")
