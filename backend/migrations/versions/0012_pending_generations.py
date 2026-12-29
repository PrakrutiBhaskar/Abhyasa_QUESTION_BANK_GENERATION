"""Pending generations: questions queued while the AI model has no credits.

Adds the `pending_generations` table. New table only, so existing data is
untouched.

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-10
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None
# The app's startup schema sync (create_all) may already have made the table.


def upgrade() -> None:
    if sa.inspect(op.get_bind()).has_table("pending_generations"):
        return
    op.create_table(
        "pending_generations",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        sa.Column("user_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("signature", sa.Text(), nullable=False),
        sa.Column("requested", sa.Integer(), nullable=False),
        sa.Column("fulfilled", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("status", sa.Text(), nullable=False, server_default="pending"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "status IN ('pending', 'done', 'failed', 'cancelled')",
            name="ck_pending_generations_status",
        ),
    )
    op.create_index("ix_pending_generations_user_id", "pending_generations", ["user_id"])
    op.create_index(
        "ix_pending_generations_due", "pending_generations", ["status", "next_attempt_at"]
    )


def downgrade() -> None:
    op.drop_table("pending_generations")
