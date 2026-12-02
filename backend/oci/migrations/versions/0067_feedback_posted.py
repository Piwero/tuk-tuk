"""Posting Feedback to GitHub (ADR 0023, issue #617): the number and URL of
the GitHub Issue a Feedback was posted as.

Revision ID: 0067_feedback_posted
Revises: 0066_feedback_dismiss
"""

import sqlalchemy as sa
from alembic import op

revision = "0067_feedback_posted"
down_revision = "0066_feedback_dismiss"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("feedback", sa.Column("issue_number", sa.Integer(), nullable=True))
    op.add_column("feedback", sa.Column("issue_url", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("feedback", "issue_url")
    op.drop_column("feedback", "issue_number")
