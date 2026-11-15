"""A reply sent through Cortex counts as answered (Hộp thư "Đang chờ", "Khách im", the morning lists)

`conversation.last_sent_at`: the last message the outbox worker got out (staff typed it, staff approved an AI draft, or the
AI sent it itself). The platform echoes Cortex's own sends as `bot`, which moves no clock, so with `last_staff_at` alone
every customer answered through Cortex stayed "waiting". The lists key on `greatest(last_staff_at, last_sent_at)`
(`Conversation.answered_at`); `last_staff_at` keeps its meaning (a person spoke on the platform), which drives STAFF_ACTIVE
and the silence clock, neither of which an AI send or an approved draft should move.

Revision ID: 0052
Revises: 0051
"""
from alembic import op

revision = "0052"
down_revision = "0051"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE conversation ADD COLUMN IF NOT EXISTS last_sent_at timestamptz")
    # a fresh database already has it: 0001 builds the tables from today's models
    op.execute("""UPDATE conversation c SET last_sent_at = s.at FROM (
        SELECT conversation_id, max(sent_at) AS at FROM outbox WHERE kind = 'message' AND status = 'sent' GROUP BY conversation_id) s
        WHERE s.conversation_id = c.id AND c.last_sent_at IS NULL""")


def downgrade() -> None:
    op.execute("ALTER TABLE conversation DROP COLUMN IF EXISTS last_sent_at")
