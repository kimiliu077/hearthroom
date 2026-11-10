"""Unique unordered pair for direct threads (round 225).

Two overlapping POST /direct-threads for the same pair could both pass
the existing-thread check and insert a second row: the pair then has
two threads, the two users can land on different ones, and messages
sent in one are invisible in the other (the DM dialog's find-or-create
effect can fire twice, e.g. when the token settles after login). The
endpoint now stores the pair in canonical order and falls back to the
existing thread on a unique violation; this migration merges any
duplicates (messages and attachments move to the oldest thread),
normalizes the stored order, and adds the constraint.

Order matters: merge on the UNORDERED pair first, then normalize.
Normalizing first can collide with the surviving row on databases
where the constraint already exists (fresh databases get it from
migration 0001's create_all of the models), which aborts the upgrade.

Revision ID: 0017
"""
from alembic import op
import sqlalchemy as sa

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade():
    conn = op.get_bind()
    # 1. Merge duplicates on the unordered pair: keep the oldest thread,
    # move its messages and attachments there, then delete the rest.
    rows = conn.execute(
        sa.text("SELECT id, user_a_id, user_b_id FROM direct_threads ORDER BY created_at ASC, id ASC")
    ).fetchall()
    groups = {}
    for row_id, a_id, b_id in rows:
        key = (a_id, b_id) if a_id < b_id else (b_id, a_id)
        groups.setdefault(key, []).append((row_id, a_id, b_id))
    for (a_id, b_id), members in groups.items():
        survivor = members[0][0]
        for (dupe, _da, _db) in members[1:]:
            conn.execute(
                sa.text("UPDATE direct_messages SET thread_id = :s WHERE thread_id = :d"),
                {"s": survivor, "d": dupe},
            )
            conn.execute(
                sa.text("UPDATE attachments SET thread_id = :s WHERE thread_id = :d"),
                {"s": survivor, "d": dupe},
            )
            conn.execute(sa.text("DELETE FROM direct_threads WHERE id = :d"), {"d": dupe})
        # 2. Normalize the survivor's stored order (after the merge no
        # other row shares this pair, so this cannot collide).
        if members[0][1] > members[0][2]:
            conn.execute(
                sa.text("UPDATE direct_threads SET user_a_id = :a, user_b_id = :b WHERE id = :id"),
                {"a": a_id, "b": b_id, "id": survivor},
            )
    # 3. Unique constraint on the normalized pair, unless the table
    # already has it (fresh databases get it from 0001's create_all of
    # the models). The inspector check is dialect-portable (production
    # is PostgreSQL, tests run SQLite); batch mode is required because
    # plain create_unique_constraint is not supported on SQLite.
    inspector = sa.inspect(conn)
    constraints = inspector.get_unique_constraints("direct_threads")
    if not any(c["name"] == "uq_direct_threads_pair" for c in constraints):
        with op.batch_alter_table("direct_threads") as batch_op:
            batch_op.create_unique_constraint("uq_direct_threads_pair", ["user_a_id", "user_b_id"])


def downgrade():
    with op.batch_alter_table("direct_threads") as batch_op:
        batch_op.drop_constraint("uq_direct_threads_pair", type_="unique")
