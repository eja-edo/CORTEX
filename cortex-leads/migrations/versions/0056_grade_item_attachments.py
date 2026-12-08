"""A teacher grades by hand in Cortex (WP57): what the student attached is listed on the submission, so the teacher can open each file

`grade_item.attachments`: {id, kind, mime, size, title} per Drive file, {kind: link, url, title} per link. Read without any model.

Revision ID: 0056
Revises: 0055
"""
from alembic import op

revision = "0056"
down_revision = "0055"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE grade_item ADD COLUMN IF NOT EXISTS attachments jsonb NOT NULL DEFAULT '[]'::jsonb")


def downgrade() -> None:
    op.execute("ALTER TABLE grade_item DROP COLUMN IF EXISTS attachments")
