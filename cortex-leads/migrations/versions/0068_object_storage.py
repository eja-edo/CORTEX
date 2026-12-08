"""Cortex's own file store (WP64). Recordings and lesson documents go from the browser into an S3-compatible bucket (R2; MinIO locally) instead
of a teacher's Drive, so playing one back never waits on somebody's Google sign-in.

- `media_upload`: one upload a signed-in person opened (the bucket's multipart upload id, where it goes, what it was declared to be). Finishing
  it is the only way a file in the bucket becomes a lesson or a document; one never finished is aborted by the worker.
- `lesson.object_key` (the recording in the bucket: uploaded there, or copied from a Drive folder) and `lesson.play_key` (the version made
  for the player).
- `class_material`: `object_key`, `preview_key` (a PDF made by the worker from a Word/PowerPoint/Excel file) and the queue columns
  (`work/queue.py`) of that conversion. Existing documents (in Drive) are `done`.

Revision ID: 0068
Revises: 0067
"""
from alembic import op

revision = "0068"
down_revision = "0067"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"


def upgrade() -> None:
    op.execute("""CREATE TABLE media_upload (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        kind text NOT NULL CHECK (kind IN ('lesson', 'material')),
        class_id uuid NOT NULL REFERENCES class(id) ON DELETE CASCADE,
        session_id uuid REFERENCES class_session(id) ON DELETE SET NULL,
        object_key text NOT NULL, upload_ref text NOT NULL, name text NOT NULL, size bigint NOT NULL, content_type text NOT NULL,
        language text, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
        done_at timestamptz, aborted_at timestamptz,
        UNIQUE (tenant_id, object_key))""")
    op.execute("CREATE INDEX ix_media_upload_open ON media_upload (created_at) WHERE done_at IS NULL AND aborted_at IS NULL")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON media_upload TO cl_app")
    op.execute("ALTER TABLE media_upload ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE media_upload FORCE ROW LEVEL SECURITY")  # DESIGN A1
    op.execute(f"CREATE POLICY tenant_isolation ON media_upload USING ({TENANT}) WITH CHECK ({TENANT})")
    op.execute("ALTER TABLE lesson ADD COLUMN object_key text, ADD COLUMN play_key text")
    op.execute("""ALTER TABLE class_material ADD COLUMN object_key text, ADD COLUMN preview_key text,
        ADD COLUMN status text NOT NULL DEFAULT 'done', ADD COLUMN attempts integer NOT NULL DEFAULT 0, ADD COLUMN claimed_at timestamptz,
        ADD COLUMN error text, ADD COLUMN finished_at timestamptz,
        ADD CONSTRAINT ck_class_material_status CHECK (status IN ('queued', 'working', 'done', 'failed'))""")
    op.execute("CREATE INDEX ix_class_material_queued ON class_material (created_at) WHERE status IN ('queued', 'working')")


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_class_material_queued")
    op.execute("""ALTER TABLE class_material DROP CONSTRAINT IF EXISTS ck_class_material_status, DROP COLUMN IF EXISTS object_key,
        DROP COLUMN IF EXISTS preview_key, DROP COLUMN IF EXISTS status, DROP COLUMN IF EXISTS attempts, DROP COLUMN IF EXISTS claimed_at,
        DROP COLUMN IF EXISTS error, DROP COLUMN IF EXISTS finished_at""")
    op.execute("ALTER TABLE lesson DROP COLUMN IF EXISTS object_key, DROP COLUMN IF EXISTS play_key")
    op.execute("DROP TABLE IF EXISTS media_upload")
