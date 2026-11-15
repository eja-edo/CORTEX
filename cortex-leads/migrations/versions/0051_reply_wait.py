"""The owner sets how long a customer must stay quiet before the AI answers (Settings → AI)

`sandbox.reply_after_s`: NULL = follow the skill (`trigger.after`, else 30 s). Bounded so a slip cannot make the AI answer
mid-sentence (under 10 s) or leave a customer waiting a quarter of an hour.

Revision ID: 0051
Revises: 0050
"""
from alembic import op

revision = "0051"
down_revision = "0050"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE sandbox ADD COLUMN IF NOT EXISTS reply_after_s integer")
    # a fresh database already has it: 0001 builds the tables from today's models
    op.execute("ALTER TABLE sandbox DROP CONSTRAINT IF EXISTS ck_sandbox_reply_after_s")
    op.execute("ALTER TABLE sandbox ADD CONSTRAINT ck_sandbox_reply_after_s CHECK (reply_after_s IS NULL OR reply_after_s BETWEEN 10 AND 900)")


def downgrade() -> None:
    op.execute("ALTER TABLE sandbox DROP CONSTRAINT IF EXISTS ck_sandbox_reply_after_s")
    op.execute("ALTER TABLE sandbox DROP COLUMN IF EXISTS reply_after_s")
