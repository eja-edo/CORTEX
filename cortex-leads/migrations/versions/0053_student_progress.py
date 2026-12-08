"""Bảng theo dõi học sinh, giai đoạn 1: a class's roster, its course work and where each student stands on each piece, read from Classroom

`student` is one student of a class (Classroom's userId, the same key as `grade_item.student_ref`); `class_work` every published piece of
course work, also those a teacher made in Classroom; `student_work` one student's state on one piece (turned in, late, the grade given in
Classroom). All three are a copy Cortex refreshes when a person asks; Classroom stays the truth. They go with their class.

Revision ID: 0053
Revises: 0052
"""
from alembic import op

revision = "0053"
down_revision = "0052"
branch_labels = None
depends_on = None

TENANT = "tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid"
TABLES = ("student", "class_work", "student_work")


def upgrade() -> None:
    op.execute("""CREATE TABLE student (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        class_id uuid NOT NULL REFERENCES "class"(id) ON DELETE CASCADE, user_ref text NOT NULL, name text,
        active boolean NOT NULL DEFAULT true, synced_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_student_tenant_id_class_id_user_ref UNIQUE (tenant_id, class_id, user_ref))""")
    op.execute("""CREATE TABLE class_work (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        class_id uuid NOT NULL REFERENCES "class"(id) ON DELETE CASCADE, coursework_id text NOT NULL,
        assignment_id uuid REFERENCES assignment(id) ON DELETE SET NULL, title text NOT NULL, max_points numeric(8, 2),
        due_at timestamptz, gone boolean NOT NULL DEFAULT false, synced_at timestamptz NOT NULL,
        CONSTRAINT uq_class_work_tenant_id_class_id_coursework_id UNIQUE (tenant_id, class_id, coursework_id))""")
    op.execute("""CREATE TABLE student_work (
        id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES tenant(id),
        work_id uuid NOT NULL REFERENCES class_work(id) ON DELETE CASCADE,
        student_id uuid NOT NULL REFERENCES student(id) ON DELETE CASCADE, submission_id text NOT NULL, state text NOT NULL,
        late boolean NOT NULL DEFAULT false, assigned_grade numeric(8, 2), draft_grade numeric(8, 2), link text,
        updated_at timestamptz, synced_at timestamptz NOT NULL,
        CONSTRAINT uq_student_work_tenant_id_work_id_student_id UNIQUE (tenant_id, work_id, student_id))""")
    op.execute("CREATE INDEX ix_student_work_student ON student_work (tenant_id, student_id)")
    for t in TABLES:
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {t} TO cl_app")
        op.execute(f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {t} FORCE ROW LEVEL SECURITY")  # DESIGN A1
        op.execute(f"CREATE POLICY tenant_isolation ON {t} USING ({TENANT}) WITH CHECK ({TENANT})")


def downgrade() -> None:
    for t in reversed(TABLES):
        op.execute(f"DROP TABLE IF EXISTS {t}")
