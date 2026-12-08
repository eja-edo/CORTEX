"""Where a recording is while it is being worked on (WP59): `lesson.stage` = transcribing | summarizing, so the page can say so

Revision ID: 0058
Revises: 0057
"""
from alembic import op

revision = "0058"
down_revision = "0057"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE lesson ADD COLUMN IF NOT EXISTS stage text")


def downgrade() -> None:
    op.execute("ALTER TABLE lesson DROP COLUMN IF EXISTS stage")
