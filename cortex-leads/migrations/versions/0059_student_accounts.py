"""Students added in Cortex (WP60): an account by Gmail before the student ever signs in, and classes given to it there

`student_login.google_sub` may be empty: the owner added the student by email, and the first Google sign-in with that (verified) address
fills it in. `student.user_ref` may be empty for the same reason; `student.login_id` ties a roster row to the account and `student.origin`
says where the row came from (classroom: the roster; cortex: given in Cortex, which a Classroom sync never switches off). A student later
found on the Classroom roster under the same Google id is merged into one row at sign-in.

`student_invite_lookup` lets the sign-in find, before any business is known, exactly the accounts still waiting for the address set in
`app.login_email` for that transaction (the same shape as `student_lookup` in 0057).

Revision ID: 0059
Revises: 0058
"""
from alembic import op

revision = "0059"
down_revision = "0058"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE student_login ALTER COLUMN google_sub DROP NOT NULL")
    op.execute("ALTER TABLE student_login ADD COLUMN IF NOT EXISTS created_by text")
    op.execute("ALTER TABLE student_login ADD CONSTRAINT ck_student_login_who CHECK (google_sub IS NOT NULL OR email IS NOT NULL)")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_student_login_waiting_email ON student_login (tenant_id, lower(email)) WHERE google_sub IS NULL")
    op.execute("CREATE POLICY student_invite_lookup ON student_login FOR SELECT USING "
               "(google_sub IS NULL AND lower(email) = lower(nullif(current_setting('app.login_email', true), '')))")
    op.execute("ALTER TABLE student ALTER COLUMN user_ref DROP NOT NULL")
    op.execute("ALTER TABLE student ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'classroom'")
    op.execute("ALTER TABLE student ADD CONSTRAINT ck_student_origin CHECK (origin IN ('classroom', 'cortex'))")
    op.execute("ALTER TABLE student ADD COLUMN IF NOT EXISTS login_id uuid REFERENCES student_login(id) ON DELETE SET NULL")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_student_class_login ON student (tenant_id, class_id, login_id) WHERE login_id IS NOT NULL")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_student_class_login")
    op.execute("ALTER TABLE student DROP COLUMN IF EXISTS login_id")
    op.execute("ALTER TABLE student DROP CONSTRAINT IF EXISTS ck_student_origin")
    op.execute("ALTER TABLE student DROP COLUMN IF EXISTS origin")
    op.execute("DELETE FROM student WHERE user_ref IS NULL")
    op.execute("ALTER TABLE student ALTER COLUMN user_ref SET NOT NULL")
    op.execute("DROP POLICY IF EXISTS student_invite_lookup ON student_login")
    op.execute("DROP INDEX IF EXISTS uq_student_login_waiting_email")
    op.execute("ALTER TABLE student_login DROP CONSTRAINT IF EXISTS ck_student_login_who")
    op.execute("ALTER TABLE student_login DROP COLUMN IF EXISTS created_by")
    op.execute("DELETE FROM student_login WHERE google_sub IS NULL")
    op.execute("ALTER TABLE student_login ALTER COLUMN google_sub SET NOT NULL")
