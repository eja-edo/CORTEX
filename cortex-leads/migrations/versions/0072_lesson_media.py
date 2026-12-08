"""Bản ghi: chữ trước, video sau (WP66, DESIGN 2026-12-06). The sound the speech model hears is kept in the store (`audio_key`), the player's
version is made by its own loop after the words (`play_tries`, `play_claimed_at`), and a video's original leaves the store once it is no longer
needed (`original_removed_at`). Columns only: `lesson` keeps its RLS.

Revision ID: 0072
Revises: 0071
"""
from alembic import op

revision = "0072"
down_revision = "0071"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""ALTER TABLE lesson ADD COLUMN audio_key text, ADD COLUMN play_tries integer NOT NULL DEFAULT 0,
                  ADD COLUMN play_claimed_at timestamptz, ADD COLUMN original_removed_at timestamptz""")


def downgrade() -> None:
    op.execute("ALTER TABLE lesson DROP COLUMN audio_key, DROP COLUMN play_tries, DROP COLUMN play_claimed_at, DROP COLUMN original_removed_at")
