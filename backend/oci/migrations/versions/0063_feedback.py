"""Feedback (ADR 0023, issue #614): the "Can send Feedback" flag on User,
off for everyone including existing Users, and the Feedback table.

Revision ID: 0063_feedback
Revises: 0062_assist_enabled
"""

import sqlalchemy as sa
from alembic import op

revision = "0063_feedback"
down_revision = "0062_assist_enabled"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("can_send_feedback", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.create_table(
        "feedback",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("app_version", sa.String(64), nullable=False),
        sa.Column("route", sa.String(512), nullable=False),
        sa.Column("user_agent", sa.String(512), nullable=False),
        sa.Column("viewport_width", sa.Integer(), nullable=False),
        sa.Column("viewport_height", sa.Integer(), nullable=False),
        sa.Column("client_time", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_feedback_user_id", "feedback", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_feedback_user_id", table_name="feedback")
    op.drop_table("feedback")
    op.drop_column("users", "can_send_feedback")
