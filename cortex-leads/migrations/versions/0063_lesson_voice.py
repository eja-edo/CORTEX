"""A spoken answer to a question inside a recording (WP61c): the sound, what was heard, the AI's suggested grade and the teacher's

Revision ID: 0063
Revises: 0062
"""
from alembic import op

revision = "0063"
down_revision = "0062"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"


def upgrade() -> None:
    op.execute("""CREATE TABLE lesson_voice (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        answer_id uuid NOT NULL REFERENCES lesson_answer(id) ON DELETE CASCADE, sandbox_id uuid NOT NULL REFERENCES sandbox(id),
        audio bytea, seconds double precision NOT NULL, status text NOT NULL DEFAULT 'done', attempts integer NOT NULL DEFAULT 0,
        claimed_at timestamptz, error text, finished_at timestamptz, transcript text, proposal jsonb, final jsonb,
        decided_by text, decided_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_lesson_voice_status CHECK (status in ('queued', 'working', 'done', 'failed')),
        UNIQUE (tenant_id, answer_id))""")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON lesson_voice TO cl_app")
    op.execute("ALTER TABLE lesson_voice ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE lesson_voice FORCE ROW LEVEL SECURITY")  # DESIGN A1
    op.execute(f"CREATE POLICY tenant_isolation ON lesson_voice USING ({TENANT}) WITH CHECK ({TENANT})")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS lesson_voice")
