"""Ôn tập lại cho học sinh (WP69, docs/PHIEU-ontap.md): question sets of the business, the lesson days they are tied to, one practice round per
student × class × day, and each time a question was asked in a round. Every table under RLS FORCE (A1).

Revision ID: 0075
Revises: 0074
"""
from alembic import op

revision = "0075"
down_revision = "0074"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"
TABLES = ("question_set", "practice_question", "session_question_set", "practice_round", "practice_answer")


def upgrade() -> None:
    op.execute("""CREATE TABLE question_set (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        name text NOT NULL, topic text, created_by text,
        created_at timestamptz NOT NULL DEFAULT now(), archived_at timestamptz)""")
    op.execute("CREATE INDEX ix_question_set_tenant ON question_set (tenant_id, name)")
    op.execute("""CREATE TABLE practice_question (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        set_id uuid NOT NULL REFERENCES question_set(id) ON DELETE CASCADE,
        spec jsonb NOT NULL,
        origin text NOT NULL CONSTRAINT origin CHECK (origin in ('teacher', 'video', 'import', 'ai')),
        from_question_id uuid REFERENCES lesson_question(id) ON DELETE SET NULL,
        position integer NOT NULL DEFAULT 0, version integer NOT NULL DEFAULT 1,
        created_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), archived_at timestamptz)""")
    op.execute("CREATE INDEX ix_practice_question_set ON practice_question (tenant_id, set_id)")
    op.execute("""CREATE TABLE session_question_set (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        class_id uuid NOT NULL REFERENCES "class"(id) ON DELETE CASCADE,
        session_id uuid NOT NULL REFERENCES class_session(id) ON DELETE CASCADE,
        set_id uuid NOT NULL REFERENCES question_set(id) ON DELETE CASCADE,
        added_by text, added_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (tenant_id, session_id, set_id))""")
    op.execute("CREATE INDEX ix_session_question_set_set ON session_question_set (tenant_id, set_id)")
    op.execute("""CREATE TABLE practice_round (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        class_id uuid NOT NULL REFERENCES "class"(id) ON DELETE CASCADE,
        student_id uuid NOT NULL REFERENCES student(id) ON DELETE CASCADE,
        day date NOT NULL, items jsonb NOT NULL DEFAULT '[]'::jsonb, budget_s integer NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (tenant_id, student_id, day))""")
    op.execute("""CREATE TABLE practice_answer (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        round_id uuid NOT NULL REFERENCES practice_round(id) ON DELETE CASCADE, n integer NOT NULL,
        class_id uuid NOT NULL REFERENCES "class"(id) ON DELETE CASCADE,
        student_id uuid NOT NULL REFERENCES student(id) ON DELETE CASCADE,
        session_id uuid NOT NULL REFERENCES class_session(id) ON DELETE CASCADE,
        practice_question_id uuid REFERENCES practice_question(id) ON DELETE CASCADE,
        lesson_question_id uuid REFERENCES lesson_question(id) ON DELETE CASCADE,
        spec jsonb NOT NULL, answer jsonb NOT NULL DEFAULT '{}'::jsonb,
        correct boolean, first_correct boolean, tries integer NOT NULL DEFAULT 0, answered_at timestamptz NOT NULL DEFAULT now(),
        sandbox_id uuid REFERENCES sandbox(id),
        status text NOT NULL DEFAULT 'done' CONSTRAINT status CHECK (status in ('queued', 'working', 'done', 'failed')),
        attempts integer NOT NULL DEFAULT 0, claimed_at timestamptz, error text, finished_at timestamptz,
        audio bytea, seconds double precision NOT NULL DEFAULT 0, transcript text, proposal jsonb, final jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT one_question CHECK (num_nonnulls(practice_question_id, lesson_question_id) = 1),
        UNIQUE (tenant_id, round_id, n))""")
    op.execute("CREATE INDEX ix_practice_answer_student ON practice_answer (tenant_id, student_id, answered_at)")
    op.execute("CREATE INDEX ix_practice_answer_queue ON practice_answer (tenant_id, sandbox_id, status)")
    for t in TABLES:
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {t} TO cl_app")
        op.execute(f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {t} FORCE ROW LEVEL SECURITY")  # DESIGN A1
        op.execute(f"CREATE POLICY tenant_isolation ON {t} USING ({TENANT}) WITH CHECK ({TENANT})")


def downgrade() -> None:
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t}")
