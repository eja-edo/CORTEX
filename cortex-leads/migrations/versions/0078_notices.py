"""WP72: what each person is told about their classes (the bell), and the browsers that asked to be pushed to.

Revision ID: 0078
Revises: 0077
"""
from alembic import op

revision = "0078"
down_revision = "0077"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"


def upgrade() -> None:
    op.execute("""CREATE TABLE notice (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        user_id uuid REFERENCES app_user(id) ON DELETE CASCADE, login_id uuid REFERENCES student_login(id) ON DELETE CASCADE,
        class_id uuid NOT NULL REFERENCES "class"(id) ON DELETE CASCADE,
        kind text NOT NULL, data jsonb NOT NULL, dedupe_key text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz,
        push_status text NOT NULL DEFAULT 'queued', push_attempts integer NOT NULL DEFAULT 0, not_before timestamptz,
        expires_at timestamptz NOT NULL,
        CONSTRAINT ck_notice_kind CHECK (kind in ('schedule', 'reminder')),
        CONSTRAINT ck_notice_push_status CHECK (push_status in ('queued', 'sent', 'failed', 'skipped')),
        CONSTRAINT ck_notice_one_person CHECK ((user_id IS NULL) <> (login_id IS NULL)),
        CONSTRAINT uq_notice_tenant_id_dedupe_key UNIQUE (tenant_id, dedupe_key))""")
    op.execute("CREATE INDEX ix_notice_user ON notice (tenant_id, user_id, created_at)")
    op.execute("CREATE INDEX ix_notice_login ON notice (tenant_id, login_id, created_at)")
    op.execute("CREATE INDEX ix_notice_pick ON notice (tenant_id, push_status, not_before)")
    op.execute("""CREATE TABLE push_subscription (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        user_id uuid REFERENCES app_user(id) ON DELETE CASCADE, session_id uuid REFERENCES auth_session(id) ON DELETE CASCADE,
        login_id uuid REFERENCES student_login(id) ON DELETE CASCADE, login_version integer,
        endpoint text NOT NULL, p256dh text NOT NULL, auth text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT ck_push_subscription_one_person CHECK ((user_id IS NULL) <> (login_id IS NULL)))""")
    # one browser: at most one console person and one student at a time
    op.execute("CREATE UNIQUE INDEX uq_push_subscription_browser ON push_subscription (tenant_id, endpoint, (user_id IS NULL))")
    for table in ("notice", "push_subscription"):
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {table} TO cl_app")
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")  # DESIGN A1
        op.execute(f"CREATE POLICY tenant_isolation ON {table} USING ({TENANT}) WITH CHECK ({TENANT})")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS push_subscription")
    op.execute("DROP TABLE IF EXISTS notice")
