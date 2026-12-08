"""The student page is opened by the student's account, not by a switch on the class (WP60)

The owner adding a student in Nhân viên & quyền is what lets them in; a child who is only on a Classroom roster has no account and gets
nowhere. So `class.student_portal` goes, and the sign-in finds its businesses through the accounts: `student_account_lookup` lets through
exactly the account of the Google id in `app.login_sub`, beside `student_invite_lookup` (0059) for the waiting ones. Nothing reads the
roster before a business is known any more, so `student_lookup` (0057) goes.

Revision ID: 0060
Revises: 0059
"""
from alembic import op

revision = "0060"
down_revision = "0059"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE POLICY student_account_lookup ON student_login FOR SELECT USING "
               "(google_sub = nullif(current_setting('app.login_sub', true), ''))")
    op.execute("DROP POLICY IF EXISTS student_lookup ON student")
    op.execute('ALTER TABLE "class" DROP COLUMN IF EXISTS student_portal')


def downgrade() -> None:
    op.execute('ALTER TABLE "class" ADD COLUMN IF NOT EXISTS student_portal boolean NOT NULL DEFAULT false')
    op.execute("CREATE POLICY student_lookup ON student FOR SELECT USING "
               "(user_ref = nullif(current_setting('app.login_sub', true), ''))")
    op.execute("DROP POLICY IF EXISTS student_account_lookup ON student_login")
