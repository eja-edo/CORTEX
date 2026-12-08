"""Cài đặt AI: the model a skill runs on, picked by the owner from the models the operator has cleared (`CL_LLM_MODELS`). Empty = the default.

Revision ID: 0066
Revises: 0065
"""
from alembic import op

revision = "0066"
down_revision = "0065"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE skill_tuning ADD COLUMN model text")


def downgrade() -> None:
    op.execute("ALTER TABLE skill_tuning DROP COLUMN IF EXISTS model")
