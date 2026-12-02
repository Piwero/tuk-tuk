"""Feedback draft (ADR 0023, issue #621): the Admin's editable draft of the
future GitHub issue, kept in columns apart from the original. NULL means no
draft saved yet.

Revision ID: 0065_feedback_draft
Revises: 0064_feedback_screenshots
"""

import sqlalchemy as sa
from alembic import op

revision = "0065_feedback_draft"
down_revision = "0064_feedback_screenshots"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("feedback", sa.Column("draft_title", sa.String(256), nullable=True))
    op.add_column("feedback", sa.Column("draft_body", sa.Text(), nullable=True))
    op.add_column("feedback", sa.Column("draft_kind", sa.String(16), nullable=True))


def downgrade() -> None:
    op.drop_column("feedback", "draft_kind")
    op.drop_column("feedback", "draft_body")
    op.drop_column("feedback", "draft_title")
