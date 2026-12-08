"""A business's own tuning of a shipped skill, made from the page that uses it (bài giảng, bài tập): its own instructions in place of the
shipped text, and a few numbers within fixed bounds. The shipped skill_version row stays as it is (a version is immutable), so a newer
shipped version never collides with the business's change; the page says when the shipped text moved on after the change was made.

Revision ID: 0065
Revises: 0064
"""
from alembic import op

revision = "0065"
down_revision = "0064"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"


def upgrade() -> None:
    op.execute("""CREATE TABLE skill_tuning (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id), sandbox_id uuid NOT NULL REFERENCES sandbox(id),
        skill_name text NOT NULL, body text, limits jsonb NOT NULL DEFAULT '{}'::jsonb, based_on_version integer NOT NULL,
        updated_by text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (tenant_id, sandbox_id, skill_name))""")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON skill_tuning TO cl_app")
    op.execute("ALTER TABLE skill_tuning ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE skill_tuning FORCE ROW LEVEL SECURITY")  # DESIGN A1
    op.execute(f"CREATE POLICY tenant_isolation ON skill_tuning USING ({TENANT}) WITH CHECK ({TENANT})")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS skill_tuning")
