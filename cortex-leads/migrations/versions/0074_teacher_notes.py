"""Giáo viên sửa và tự viết nhận xét từng em trong buổi (DESIGN 2026-12-07): a note a teacher writes belongs to the lesson day
(`session_id`), not to a video, so `lesson_id` may be empty; one of the two always says where the note is from. Columns only: `lesson_note`
keeps its RLS.

Revision ID: 0074
Revises: 0073
"""
from alembic import op

revision = "0074"
down_revision = "0073"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""ALTER TABLE lesson_note ALTER COLUMN lesson_id DROP NOT NULL,
                  ADD COLUMN session_id uuid REFERENCES class_session(id) ON DELETE CASCADE,
                  ADD CONSTRAINT ck_lesson_note_from CHECK (lesson_id IS NOT NULL OR session_id IS NOT NULL)""")
    op.execute("CREATE INDEX ix_lesson_note_session ON lesson_note (tenant_id, session_id)")


def downgrade() -> None:
    op.execute("DELETE FROM lesson_note WHERE lesson_id IS NULL")
    op.execute("DROP INDEX ix_lesson_note_session")
    op.execute("ALTER TABLE lesson_note DROP CONSTRAINT ck_lesson_note_from, DROP COLUMN session_id, ALTER COLUMN lesson_id SET NOT NULL")
