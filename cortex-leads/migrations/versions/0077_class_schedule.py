"""Lịch học (Q3, docs/PHIEU-quanly.md §5): the weekly slots of a class, what differs on one date (off, moved, makeup), and where in that
timetable a lesson day came from. Occurrences are not stored.

Revision ID: 0077
Revises: 0076
"""
from alembic import op

revision = "0077"
down_revision = "0076"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"


def upgrade() -> None:
    op.execute("""CREATE TABLE class_schedule (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        class_id uuid NOT NULL REFERENCES "class"(id) ON DELETE CASCADE,
        weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
        start_min smallint NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
        minutes smallint NOT NULL CHECK (minutes BETWEEN 15 AND 480),
        place text, valid_from date NOT NULL, valid_to date, made_through date,
        created_by text, created_at timestamptz NOT NULL DEFAULT now())""")
    op.execute("CREATE INDEX ix_class_schedule_class ON class_schedule (tenant_id, class_id)")
    op.execute("""CREATE TABLE schedule_change (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        class_id uuid NOT NULL REFERENCES "class"(id) ON DELETE CASCADE,
        slot_id uuid REFERENCES class_schedule(id) ON DELETE CASCADE, on_date date,
        cancelled boolean NOT NULL DEFAULT false,
        new_date date, new_start_min smallint CHECK (new_start_min BETWEEN 0 AND 1439),
        new_minutes smallint CHECK (new_minutes BETWEEN 15 AND 480), new_place text,
        note text, made boolean NOT NULL DEFAULT false, created_by text, created_at timestamptz NOT NULL DEFAULT now(),
        CHECK ((slot_id IS NULL) = (on_date IS NULL)),
        CHECK (cancelled OR (new_date IS NOT NULL AND new_start_min IS NOT NULL AND new_minutes IS NOT NULL)),
        UNIQUE (tenant_id, slot_id, on_date))""")
    op.execute("CREATE INDEX ix_schedule_change_class ON schedule_change (tenant_id, class_id)")
    for table in ("class_schedule", "schedule_change"):
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {table} TO cl_app")
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")  # DESIGN A1
        op.execute(f"CREATE POLICY tenant_isolation ON {table} USING ({TENANT}) WITH CHECK ({TENANT})")
    # IF NOT EXISTS: a fresh database may already have them, `class_session` being created from the models by an earlier revision.
    op.execute("""ALTER TABLE class_session
        ADD COLUMN IF NOT EXISTS slot_id uuid, ADD COLUMN IF NOT EXISTS slot_date date, ADD COLUMN IF NOT EXISTS change_id uuid""")
    op.execute("""ALTER TABLE class_session
        ADD CONSTRAINT fk_class_session_slot FOREIGN KEY (slot_id) REFERENCES class_schedule(id) ON DELETE SET NULL,
        ADD CONSTRAINT fk_class_session_change FOREIGN KEY (change_id) REFERENCES schedule_change(id) ON DELETE SET NULL""")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_class_session_slot ON class_session (tenant_id, slot_id, slot_date) WHERE slot_id IS NOT NULL")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_class_session_change ON class_session (tenant_id, change_id) WHERE change_id IS NOT NULL")


def downgrade() -> None:
    op.execute("ALTER TABLE class_session DROP COLUMN slot_id, DROP COLUMN slot_date, DROP COLUMN change_id")
    op.execute("DROP TABLE IF EXISTS schedule_change")
    op.execute("DROP TABLE IF EXISTS class_schedule")
