"""Feedback screenshots (ADR 0023, issue #615): the images attached to a
Feedback, stored as bytes in Postgres.

Revision ID: 0064_feedback_screenshots
Revises: 0063_feedback
"""

import sqlalchemy as sa
from alembic import op

revision = "0064_feedback_screenshots"
down_revision = "0063_feedback"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "feedback_screenshots",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "feedback_id",
            sa.Integer(),
            sa.ForeignKey("feedback.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("content_type", sa.String(32), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=True),
    )
    op.create_index("ix_feedback_screenshots_feedback_id", "feedback_screenshots", ["feedback_id"])


def downgrade() -> None:
    op.drop_index("ix_feedback_screenshots_feedback_id", table_name="feedback_screenshots")
    op.drop_table("feedback_screenshots")
