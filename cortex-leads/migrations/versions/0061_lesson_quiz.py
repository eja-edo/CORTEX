"""Questions inside a lesson's recording (WP61): `lesson.segments` (when each sentence was said), `lesson_quiz`, `lesson_question`, `lesson_answer`

The recording itself is never changed: a question carries the stretch of it the player leaves out and asks in its place.

Revision ID: 0061
Revises: 0060
"""
from alembic import op

revision = "0061"
down_revision = "0060"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"
TABLES = ("lesson_quiz", "lesson_question", "lesson_answer")


def upgrade() -> None:
    op.execute("ALTER TABLE lesson ADD COLUMN IF NOT EXISTS segments jsonb")
    op.execute("""CREATE TABLE lesson_quiz (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        lesson_id uuid NOT NULL REFERENCES lesson(id) ON DELETE CASCADE, class_id uuid NOT NULL REFERENCES "class"(id) ON DELETE CASCADE,
        sandbox_id uuid NOT NULL REFERENCES sandbox(id), kinds text[] NOT NULL DEFAULT '{}', max_items integer NOT NULL DEFAULT 10,
        status text NOT NULL DEFAULT 'done', attempts integer NOT NULL DEFAULT 0, claimed_at timestamptz, error text, finished_at timestamptz,
        published_at timestamptz, published_by text, created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_lesson_quiz_status CHECK (status in ('queued', 'working', 'done', 'failed')),
        UNIQUE (tenant_id, lesson_id))""")
    op.execute("""CREATE TABLE lesson_question (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        lesson_id uuid NOT NULL REFERENCES lesson(id) ON DELETE CASCADE, class_id uuid NOT NULL REFERENCES "class"(id) ON DELETE CASCADE,
        at_s double precision NOT NULL, cut_to double precision, quote text NOT NULL DEFAULT '', spec jsonb NOT NULL,
        origin text NOT NULL, status text NOT NULL DEFAULT 'draft', decided_by text, decided_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_lesson_question_origin CHECK (origin in ('ai', 'teacher')),
        CONSTRAINT ck_lesson_question_status CHECK (status in ('draft', 'approved', 'rejected')),
        CONSTRAINT ck_lesson_question_cut CHECK (at_s >= 0 and (cut_to is null or cut_to > at_s)))""")
    op.execute("CREATE INDEX ix_lesson_question_lesson ON lesson_question (tenant_id, lesson_id)")
    op.execute("""CREATE TABLE lesson_answer (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        question_id uuid NOT NULL REFERENCES lesson_question(id) ON DELETE CASCADE, student_id uuid NOT NULL REFERENCES student(id) ON DELETE CASCADE,
        answer jsonb NOT NULL, correct boolean, first_correct boolean, tries integer NOT NULL DEFAULT 1, answered_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (tenant_id, question_id, student_id))""")
    for t in TABLES:
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {t} TO cl_app")
        op.execute(f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {t} FORCE ROW LEVEL SECURITY")  # DESIGN A1
        op.execute(f"CREATE POLICY tenant_isolation ON {t} USING ({TENANT}) WITH CHECK ({TENANT})")


def downgrade() -> None:
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t}")
    op.execute("ALTER TABLE lesson DROP COLUMN IF EXISTS segments")
