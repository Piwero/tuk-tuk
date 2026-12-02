"""Assist shares the Assistant's provider (ADR 0005, as amended): its own
Ollama base URL and model are dropped, and an on/off switch takes their
place. The switch starts off for everyone, including Users who had Ollama
set up, because Quick-Add text would now go to the Assistant's provider
rather than a local model, and that is theirs to opt in to.

Revision ID: 0062_assist_enabled
Revises: 0061_google_sso
"""

import sqlalchemy as sa
from alembic import op

revision = "0062_assist_enabled"
down_revision = "0061_google_sso"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "user_settings",
        sa.Column("assist_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.drop_column("user_settings", "assist_ollama_base_url")
    op.drop_column("user_settings", "assist_model")


def downgrade() -> None:
    op.add_column("user_settings", sa.Column("assist_model", sa.String(255), nullable=True))
    op.add_column(
        "user_settings", sa.Column("assist_ollama_base_url", sa.String(255), nullable=True)
    )
    op.drop_column("user_settings", "assist_enabled")
