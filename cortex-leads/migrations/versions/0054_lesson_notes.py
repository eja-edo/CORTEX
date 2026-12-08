"""What the teacher said to each student in a lesson (WP55): `lesson_note`, a student's nicknames, and where reading them out stands

The recap stays about the whole class and goes out as before. A second, separate pass reads the transcript again for remarks to one
student; the model sees placeholders only and code ties them to `student` rows. A note is a draft until a teacher approves it.

Revision ID: 0054
Revises: 0053
"""
from alembic import op

revision = "0054"
down_revision = "0053"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"


def upgrade() -> None:
    op.execute("ALTER TABLE student ADD COLUMN IF NOT EXISTS aliases text[] NOT NULL DEFAULT '{}'")
    op.execute("ALTER TABLE lesson ADD COLUMN IF NOT EXISTS notes_done_at timestamptz")
    op.execute("ALTER TABLE lesson ADD COLUMN IF NOT EXISTS notes_attempts integer NOT NULL DEFAULT 0")
    op.execute("ALTER TABLE lesson ADD COLUMN IF NOT EXISTS notes_error text")
    op.execute("""CREATE TABLE lesson_note (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        lesson_id uuid NOT NULL REFERENCES lesson(id) ON DELETE CASCADE, class_id uuid NOT NULL REFERENCES "class"(id) ON DELETE CASCADE,
        student_id uuid REFERENCES student(id) ON DELETE SET NULL, candidates text[] NOT NULL DEFAULT '{}',
        kind text NOT NULL, note text NOT NULL, quote text NOT NULL, status text NOT NULL DEFAULT 'draft',
        decided_by text, decided_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_lesson_note_kind CHECK (kind in ('praise', 'needs_work', 'reminder')),
        CONSTRAINT ck_lesson_note_status CHECK (status in ('draft', 'approved', 'rejected')))""")
    op.execute("CREATE INDEX ix_lesson_note_lesson ON lesson_note (tenant_id, lesson_id)")
    op.execute("CREATE INDEX ix_lesson_note_student ON lesson_note (tenant_id, student_id)")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON lesson_note TO cl_app")
    op.execute("ALTER TABLE lesson_note ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE lesson_note FORCE ROW LEVEL SECURITY")  # DESIGN A1
    op.execute(f"CREATE POLICY tenant_isolation ON lesson_note USING ({TENANT}) WITH CHECK ({TENANT})")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS lesson_note")
    for col in ("notes_error", "notes_attempts", "notes_done_at"):
        op.execute(f"ALTER TABLE lesson DROP COLUMN IF EXISTS {col}")
    op.execute("ALTER TABLE student DROP COLUMN IF EXISTS aliases")
