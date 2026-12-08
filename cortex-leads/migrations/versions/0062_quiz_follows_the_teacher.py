"""A drafted question follows how the teacher asked (WP61b): the style they asked in, the same question or a similar one, and the list of all they asked

Revision ID: 0062
Revises: 0061
"""
from alembic import op

revision = "0062"
down_revision = "0061"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE lesson_quiz ADD COLUMN mode text NOT NULL DEFAULT 'auto' CONSTRAINT ck_lesson_quiz_mode CHECK (mode in ('auto', 'same', 'similar'))")
    op.execute("ALTER TABLE lesson_quiz ADD COLUMN seen jsonb NOT NULL DEFAULT '[]'::jsonb")
    op.execute("ALTER TABLE lesson_question ADD COLUMN asked_as text")
    op.execute("ALTER TABLE lesson_question ADD COLUMN mode text CONSTRAINT ck_lesson_question_mode CHECK (mode in ('same', 'similar'))")


def downgrade() -> None:
    for t, col in (("lesson_question", "mode"), ("lesson_question", "asked_as"), ("lesson_quiz", "seen"), ("lesson_quiz", "mode")):
        op.execute(f"ALTER TABLE {t} DROP COLUMN IF EXISTS {col}")
