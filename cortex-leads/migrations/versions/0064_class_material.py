"""Documents of a lesson day (WP62): `class_material`, and the Drive folder of a class they are kept in

Revision ID: 0064
Revises: 0063
"""
from alembic import op

revision = "0064"
down_revision = "0063"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"


def upgrade() -> None:
    op.execute('ALTER TABLE "class" ADD COLUMN IF NOT EXISTS materials_folder_id text')
    op.execute("""CREATE TABLE class_material (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        class_id uuid NOT NULL REFERENCES "class"(id) ON DELETE CASCADE,
        session_id uuid NOT NULL REFERENCES class_session(id) ON DELETE CASCADE,
        file_id text NOT NULL, preview_file_id text, name text NOT NULL, size bigint NOT NULL DEFAULT 0,
        created_by text, created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (tenant_id, class_id, file_id))""")
    op.execute("CREATE INDEX ix_class_material_session ON class_material (tenant_id, session_id, created_at)")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON class_material TO cl_app")
    op.execute("ALTER TABLE class_material ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE class_material FORCE ROW LEVEL SECURITY")  # DESIGN A1
    op.execute(f"CREATE POLICY tenant_isolation ON class_material USING ({TENANT}) WITH CHECK ({TENANT})")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS class_material")
    op.execute('ALTER TABLE "class" DROP COLUMN IF EXISTS materials_folder_id')
