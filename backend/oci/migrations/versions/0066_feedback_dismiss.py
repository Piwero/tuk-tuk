"""Dismissing Feedback (ADR 0023, issue #616): when an Admin resolved it and
the optional reason shown to the reporter.

Revision ID: 0066_feedback_dismiss
Revises: 0065_feedback_draft
"""

import sqlalchemy as sa
from alembic import op

revision = "0066_feedback_dismiss"
down_revision = "0065_feedback_draft"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("feedback", sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("feedback", sa.Column("dismissal_reason", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("feedback", "dismissal_reason")
    op.drop_column("feedback", "resolved_at")
