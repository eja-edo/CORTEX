"""Câu hỏi trong video: the kinds a teacher puts first (a class that wants spoken answers more than written ones), and the class's last setup,
offered again the next time someone drafts for that class.

Revision ID: 0067
Revises: 0066
"""
from alembic import op

revision = "0067"
down_revision = "0066"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE lesson_quiz ADD COLUMN prefer text[] NOT NULL DEFAULT '{}'")
    op.execute("ALTER TABLE class ADD COLUMN quiz_setup jsonb")


def downgrade() -> None:
    op.execute("ALTER TABLE class DROP COLUMN IF EXISTS quiz_setup")
    op.execute("ALTER TABLE lesson_quiz DROP COLUMN IF EXISTS prefer")
