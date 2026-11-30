"""Initial Civic Lens schema (portable SQLite & PostgreSQL/PostGIS)."""

from __future__ import annotations

revision = "0001_initial_schema"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Managed via Base.metadata.create_all and Alembic autogenerate in target environment
    pass


def downgrade() -> None:
    pass
