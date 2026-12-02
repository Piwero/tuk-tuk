"""Dismissing Feedback (ADR 0023, issue #616): when an Admin resolved it and
the optional reason shown to the reporter.

Revision ID: 0065_feedback_dismiss
Revises: 0064_feedback_screenshots
"""

import sqlalchemy as sa
from alembic import op

revision = "0065_feedback_dismiss"
down_revision = "0064_feedback_screenshots"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("feedback", sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("feedback", sa.Column("dismissal_reason", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("feedback", "dismissal_reason")
    op.drop_column("feedback", "resolved_at")
