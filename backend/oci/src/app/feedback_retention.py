"""Lazy retention of Feedback screenshots (ADR 0023, issue #619).

Screenshots of Feedback that was Posted or Dismissed more than 90 days ago
lose their bytes; the row (type, size) stays so readers can say they
expired, and the Feedback's text, status and issue link are untouched. It
runs at the start of every read of Feedback, with the injected clock: there
is no scheduler. A New item (a reopened one included) is never purged.
"""

from datetime import timedelta

from fastapi import Request
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Feedback, FeedbackScreenshot

RETENTION = timedelta(days=90)


async def purge_expired_screenshots(request: Request, session: AsyncSession) -> None:
    cutoff = request.app.state.clock() - RETENTION
    expired = select(Feedback.id).where(
        Feedback.status.in_(("posted", "dismissed")), Feedback.resolved_at < cutoff
    )
    result = await session.execute(
        update(FeedbackScreenshot)
        .where(FeedbackScreenshot.feedback_id.in_(expired), FeedbackScreenshot.data.is_not(None))
        .values(data=None)
    )
    if result.rowcount:  # type: ignore[attr-defined]
        await session.commit()
