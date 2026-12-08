"""Cổng học sinh (WP58a): a student signs in with Google and sees their own classes, work and results

`student_login` is one Google account in one business (the same child in three classes is one row; the classes are found through
`student.user_ref = google_sub`). `class.student_portal` opens a class to its students (off until the owner turns it on);
`class.student_sees_notes` says whether a teacher's approved remarks about a student show on that student's page.

The sign-in has to find the businesses a Google account studies in before any business is known, like the console's sign-in by email
(0015): `student_lookup` lets through exactly the roster rows whose `user_ref` is the one set in `app.login_sub` for that transaction.

Revision ID: 0057
Revises: 0056
"""
from alembic import op

revision = "0057"
down_revision = "0056"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"


def upgrade() -> None:
    op.execute("""CREATE TABLE student_login (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        google_sub text NOT NULL, email text, display_name text,
        status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
        token_version integer NOT NULL DEFAULT 0,
        first_login_at timestamptz NOT NULL DEFAULT now(), last_login_at timestamptz,
        UNIQUE (tenant_id, google_sub))""")
    op.execute("GRANT SELECT, INSERT, UPDATE ON student_login TO cl_app")  # never DELETE: a locked student stays locked
    op.execute("ALTER TABLE student_login ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE student_login FORCE ROW LEVEL SECURITY")  # DESIGN A1
    op.execute(f"CREATE POLICY tenant_isolation ON student_login USING ({TENANT}) WITH CHECK ({TENANT})")
    op.execute("CREATE POLICY student_lookup ON student FOR SELECT USING "
               "(user_ref = nullif(current_setting('app.login_sub', true), ''))")
    op.execute('ALTER TABLE "class" ADD COLUMN IF NOT EXISTS student_portal boolean NOT NULL DEFAULT false')
    op.execute('ALTER TABLE "class" ADD COLUMN IF NOT EXISTS student_sees_notes boolean NOT NULL DEFAULT true')


def downgrade() -> None:
    op.execute('ALTER TABLE "class" DROP COLUMN IF EXISTS student_sees_notes')
    op.execute('ALTER TABLE "class" DROP COLUMN IF EXISTS student_portal')
    op.execute("DROP POLICY IF EXISTS student_lookup ON student")
    op.execute("DROP TABLE IF EXISTS student_login")
