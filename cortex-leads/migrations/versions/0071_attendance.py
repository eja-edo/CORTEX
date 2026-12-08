"""Điểm danh tay (Q2, docs/PHIEU-quanly.md §4): one row per student × lesson day, typed by a teacher. No row: not marked yet. Goes with the day
and with the student; a Meet roll call (PHIEU-meet.md) would later only fill this same table.

Revision ID: 0071
Revises: 0070
"""
from alembic import op

revision = "0071"
down_revision = "0070"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"


def upgrade() -> None:
    op.execute("""CREATE TABLE attendance (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        class_id uuid NOT NULL REFERENCES "class"(id) ON DELETE CASCADE,
        session_id uuid NOT NULL REFERENCES class_session(id) ON DELETE CASCADE,
        student_id uuid NOT NULL REFERENCES student(id) ON DELETE CASCADE,
        status text NOT NULL CONSTRAINT status CHECK (status in ('present', 'late', 'absent', 'excused')),
        note text, marked_by text, marked_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (tenant_id, session_id, student_id))""")
    op.execute("CREATE INDEX ix_attendance_class ON attendance (tenant_id, class_id, student_id)")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON attendance TO cl_app")
    op.execute("ALTER TABLE attendance ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE attendance FORCE ROW LEVEL SECURITY")  # DESIGN A1
    op.execute(f"CREATE POLICY tenant_isolation ON attendance USING ({TENANT}) WITH CHECK ({TENANT})")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS attendance")
