"""A submission handed in again is graded again (DESIGN 2026-12-07): `handed_in_at` is when the student handed in what the row holds;
`previous` keeps the decisions made on earlier hand-ins. Columns only: `grade_item` keeps its RLS.

Revision ID: 0076
Revises: 0075
"""
from alembic import op

revision = "0076"
down_revision = "0075"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""ALTER TABLE grade_item ADD COLUMN handed_in_at timestamptz,
                  ADD COLUMN previous jsonb NOT NULL DEFAULT '[]'::jsonb""")


def downgrade() -> None:
    op.execute("ALTER TABLE grade_item DROP COLUMN handed_in_at, DROP COLUMN previous")
