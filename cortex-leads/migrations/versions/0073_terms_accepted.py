"""Chủ trung tâm đồng ý Điều khoản và Chính sách quyền riêng tư (WP67, DESIGN 2026-12-07): which version the business agreed to, when, by whom.
Columns on `tenant` only.

Revision ID: 0073
Revises: 0072
"""
from alembic import op

revision = "0073"
down_revision = "0072"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""ALTER TABLE tenant ADD COLUMN IF NOT EXISTS terms_version text, ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz,
                  ADD COLUMN IF NOT EXISTS terms_accepted_by text""")  # 0001 builds `tenant` from today's models


def downgrade() -> None:
    op.execute("ALTER TABLE tenant DROP COLUMN IF EXISTS terms_version, DROP COLUMN IF EXISTS terms_accepted_at, DROP COLUMN IF EXISTS terms_accepted_by")
