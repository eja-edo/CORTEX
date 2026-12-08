"""Lesson days (buổi học, WP56): a class's recordings and work grouped by the day they belong to

`class_session` is made by a teacher; `lesson.session_id` and `assignment.session_id` say which day a recording or a piece of work is of
(None: not sorted yet, which is where everything from before stays). `class_work.topic_id` is Classroom's topic of the work, so work a
teacher files in Classroom under a day's topic belongs to that day.

Revision ID: 0055
Revises: 0054
"""
from alembic import op

revision = "0055"
down_revision = "0054"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"


def upgrade() -> None:
    op.execute("""CREATE TABLE class_session (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        class_id uuid NOT NULL REFERENCES "class"(id) ON DELETE CASCADE, title text NOT NULL, held_on date, topic_id text,
        created_by text, created_at timestamptz NOT NULL DEFAULT now())""")
    op.execute("CREATE INDEX ix_class_session_class ON class_session (tenant_id, class_id, held_on)")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON class_session TO cl_app")
    op.execute("ALTER TABLE class_session ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE class_session FORCE ROW LEVEL SECURITY")  # DESIGN A1
    op.execute(f"CREATE POLICY tenant_isolation ON class_session USING ({TENANT}) WITH CHECK ({TENANT})")
    for t in ("lesson", "assignment"):
        op.execute(f"ALTER TABLE {t} ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES class_session(id) ON DELETE SET NULL")
    op.execute("ALTER TABLE class_work ADD COLUMN IF NOT EXISTS topic_id text")


def downgrade() -> None:
    op.execute("ALTER TABLE class_work DROP COLUMN IF EXISTS topic_id")
    for t in ("lesson", "assignment"):
        op.execute(f"ALTER TABLE {t} DROP COLUMN IF EXISTS session_id")
    op.execute("DROP TABLE IF EXISTS class_session")
