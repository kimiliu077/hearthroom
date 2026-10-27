"""account verification, terms, and security events
Revision ID: 0012
"""
from alembic import op
import sqlalchemy as sa

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    names = set(inspector.get_table_names())
    user_columns = {column["name"] for column in inspector.get_columns("users")}
    with op.batch_alter_table("users") as batch:
        if "email_verified_at" not in user_columns:
            batch.add_column(sa.Column("email_verified_at", sa.DateTime(timezone=True), nullable=True))
        if "terms_accepted_at" not in user_columns:
            batch.add_column(sa.Column("terms_accepted_at", sa.DateTime(timezone=True), nullable=True))
        if "terms_version" not in user_columns:
            batch.add_column(sa.Column("terms_version", sa.String(32), nullable=True))
    # Existing accounts predate verification and terms collection. Preserve
    # access; the current terms are shown in-product and new accounts consent.
    op.execute(sa.text("UPDATE users SET email_verified_at=created_at WHERE email_verified_at IS NULL"))
    if "account_tokens" not in names:
        op.create_table(
            "account_tokens",
            sa.Column("id", sa.String(), primary_key=True),
            sa.Column("user_id", sa.String(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("purpose", sa.String(32), nullable=False),
            sa.Column("token_hash", sa.String(), nullable=False, unique=True),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        for column in ("user_id", "purpose", "token_hash", "expires_at"):
            op.create_index(f"ix_account_tokens_{column}", "account_tokens", [column])
    if "security_events" not in names:
        op.create_table(
            "security_events",
            sa.Column("id", sa.String(), primary_key=True),
            sa.Column("event_type", sa.String(64), nullable=False),
            sa.Column("outcome", sa.String(32), nullable=False),
            sa.Column("actor_id", sa.String(), nullable=True),
            sa.Column("subject_hash", sa.String(64), nullable=True),
            sa.Column("client_hash", sa.String(64), nullable=False),
            sa.Column("detail", sa.JSON(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        for column in ("event_type", "outcome", "actor_id", "subject_hash", "client_hash", "created_at"):
            op.create_index(f"ix_security_events_{column}", "security_events", [column])


def downgrade():
    names = set(sa.inspect(op.get_bind()).get_table_names())
    for name in ("security_events", "account_tokens"):
        if name in names:
            op.drop_table(name)
    user_columns = {column["name"] for column in sa.inspect(op.get_bind()).get_columns("users")}
    with op.batch_alter_table("users") as batch:
        for column in ("terms_version", "terms_accepted_at", "email_verified_at"):
            if column in user_columns:
                batch.drop_column(column)
