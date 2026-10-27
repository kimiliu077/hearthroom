"""persistent security controls and invitations
Revision ID: 0011
"""
from alembic import op
import sqlalchemy as sa

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None

def upgrade():
    names=set(sa.inspect(op.get_bind()).get_table_names())
    group_columns={column["name"] for column in sa.inspect(op.get_bind()).get_columns("groups")}
    if "retention_days" not in group_columns: op.add_column("groups",sa.Column("retention_days",sa.Integer(),nullable=True))
    if "registration_invites" not in names:
        op.create_table("registration_invites",sa.Column("id",sa.String(),primary_key=True),sa.Column("token_hash",sa.String(),nullable=False,unique=True),sa.Column("email",sa.String(),nullable=False),sa.Column("group_id",sa.String(),nullable=False),sa.Column("created_by",sa.String(),nullable=False),sa.Column("expires_at",sa.DateTime(timezone=True),nullable=False),sa.Column("used_at",sa.DateTime(timezone=True)),sa.Column("created_at",sa.DateTime(timezone=True),nullable=False))
        for c in ("token_hash","email","group_id","created_by","expires_at"): op.create_index(f"ix_registration_invites_{c}","registration_invites",[c])
    if "rate_limit_buckets" not in names:
        op.create_table("rate_limit_buckets",sa.Column("id",sa.String(),primary_key=True),sa.Column("bucket_key",sa.String(),nullable=False),sa.Column("window_start",sa.Integer(),nullable=False),sa.Column("count",sa.Integer(),nullable=False),sa.Column("expires_at",sa.DateTime(timezone=True),nullable=False),sa.UniqueConstraint("bucket_key","window_start"))
        for c in ("bucket_key","window_start","expires_at"): op.create_index(f"ix_rate_limit_buckets_{c}","rate_limit_buckets",[c])
    if "ai_usage_buckets" not in names:
        op.create_table("ai_usage_buckets",sa.Column("id",sa.String(),primary_key=True),sa.Column("scope_key",sa.String(),nullable=False),sa.Column("day",sa.String(),nullable=False),sa.Column("requests",sa.Integer(),nullable=False),sa.Column("reserved_tokens",sa.Integer(),nullable=False),sa.Column("updated_at",sa.DateTime(timezone=True),nullable=False),sa.UniqueConstraint("scope_key","day"))
        for c in ("scope_key","day"): op.create_index(f"ix_ai_usage_buckets_{c}","ai_usage_buckets",[c])
    # Preserve the oldest duplicate while making legacy client request IDs safe
    # to constrain on both PostgreSQL and SQLite.
    op.execute(sa.text("UPDATE messages SET client_request_id=NULL WHERE id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY group_id,sender_id,client_request_id ORDER BY created_at,id) AS rn FROM messages WHERE client_request_id IS NOT NULL) duplicates WHERE rn>1)"))
    op.execute(sa.text("UPDATE direct_messages SET client_request_id=NULL WHERE id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY thread_id,sender_id,client_request_id ORDER BY created_at,id) AS rn FROM direct_messages WHERE client_request_id IS NOT NULL) duplicates WHERE rn>1)"))
    message_constraints={item["name"] for item in sa.inspect(op.get_bind()).get_unique_constraints("messages")}
    direct_constraints={item["name"] for item in sa.inspect(op.get_bind()).get_unique_constraints("direct_messages")}
    if "uq_messages_client_request" not in message_constraints:
        with op.batch_alter_table("messages") as batch: batch.create_unique_constraint("uq_messages_client_request",["group_id","sender_id","client_request_id"])
    if "uq_direct_messages_client_request" not in direct_constraints:
        with op.batch_alter_table("direct_messages") as batch: batch.create_unique_constraint("uq_direct_messages_client_request",["thread_id","sender_id","client_request_id"])

def downgrade():
    names=set(sa.inspect(op.get_bind()).get_table_names())
    for name in ("ai_usage_buckets","rate_limit_buckets","registration_invites"):
        if name in names: op.drop_table(name)
    if "messages" in names:
        with op.batch_alter_table("messages") as batch: batch.drop_constraint("uq_messages_client_request",type_="unique")
    if "direct_messages" in names:
        with op.batch_alter_table("direct_messages") as batch: batch.drop_constraint("uq_direct_messages_client_request",type_="unique")
    group_columns={column["name"] for column in sa.inspect(op.get_bind()).get_columns("groups")}
    if "retention_days" in group_columns: op.drop_column("groups","retention_days")
