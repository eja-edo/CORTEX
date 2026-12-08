"""How much of a lesson's recording each student has watched (WP65): one row per student × lesson with the parts actually played (merged
second ranges), how long that is, where they stopped, and when. Not every click: only what a teacher needs and what lets the student resume.

Revision ID: 0070
Revises: 0069
"""
from alembic import op

revision = "0070"
down_revision = "0069"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"


def upgrade() -> None:
    op.execute("""CREATE TABLE lesson_view (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        lesson_id uuid NOT NULL REFERENCES lesson(id) ON DELETE CASCADE,
        student_id uuid NOT NULL REFERENCES student(id) ON DELETE CASCADE,
        ranges jsonb NOT NULL DEFAULT '[]'::jsonb, watched_s double precision NOT NULL DEFAULT 0, duration_s double precision NOT NULL DEFAULT 0,
        position_s double precision NOT NULL DEFAULT 0, opens integer NOT NULL DEFAULT 0, spent_s double precision NOT NULL DEFAULT 0,
        first_at timestamptz NOT NULL DEFAULT now(), last_at timestamptz NOT NULL DEFAULT now(), done_at timestamptz,
        UNIQUE (tenant_id, lesson_id, student_id))""")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON lesson_view TO cl_app")
    op.execute("ALTER TABLE lesson_view ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE lesson_view FORCE ROW LEVEL SECURITY")  # DESIGN A1
    op.execute(f"CREATE POLICY tenant_isolation ON lesson_view USING ({TENANT}) WITH CHECK ({TENANT})")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS lesson_view")
