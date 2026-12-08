"""Cài đặt AI: which kinds of question «Câu hỏi trong video» may draft and which it puts first, chosen once for the business in the AI
settings instead of on each lesson (`skill_tuning.choices`, e.g. {"kinds": [...], "prefer": [...]}; empty = the shipped default).

Revision ID: 0069
Revises: 0068
"""
from alembic import op

revision = "0069"
down_revision = "0068"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE skill_tuning ADD COLUMN choices jsonb NOT NULL DEFAULT '{}'::jsonb")


def downgrade() -> None:
    op.execute("ALTER TABLE skill_tuning DROP COLUMN IF EXISTS choices")
