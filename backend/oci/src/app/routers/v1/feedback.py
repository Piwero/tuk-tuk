"""Users send Feedback (ADR 0023, issue #614).

Feedback is not an owned resource (see `models.Feedback`): the reporter is
the explicit `user_id`, and this router only ever writes the signed-in
User's own.
"""

from datetime import datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select

from app.current_user import CurrentUserDep
from app.db import SessionDep
from app.errors import APIError
from app.models import Feedback

router = APIRouter(prefix="/api/v1/feedback", tags=["feedback"])

RATE_LIMIT = 10
RATE_WINDOW = timedelta(hours=24)
MAX_DESCRIPTION_LENGTH = 5000


class Viewport(BaseModel):
    width: int = Field(ge=0, le=100_000)
    height: int = Field(ge=0, le=100_000)


class FeedbackContext(BaseModel):
    """What the client captured on its own when the form was submitted."""

    app_version: str = Field(max_length=64)
    route: str = Field(max_length=512)
    user_agent: str = Field(max_length=512)
    viewport: Viewport
    client_time: datetime


class FeedbackCreate(BaseModel):
    kind: Literal["bug", "feature_request"]
    description: str = Field(max_length=MAX_DESCRIPTION_LENGTH)
    context: FeedbackContext

    @field_validator("description")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("A description is required")
        return value


class FeedbackSent(BaseModel):
    id: int
    kind: str
    status: str
    created_at: datetime


class MyFeedbackItem(BaseModel):
    id: int
    kind: str
    status: str
    created_at: datetime
    description: str
    dismissal_reason: str | None
    resolved_at: datetime | None


class MyFeedbackList(BaseModel):
    items: list[MyFeedbackItem]


@router.get("")
async def list_my_feedback(session: SessionDep, user: CurrentUserDep) -> MyFeedbackList:
    """The signed-in User's own Feedback, newest first. Read-only, and open
    to a User whose access was revoked. Feedback is not owner-filtered, so
    this filters on `user_id` explicitly."""
    rows = await session.scalars(
        select(Feedback)
        .where(Feedback.user_id == user.id)
        .order_by(Feedback.created_at.desc(), Feedback.id.desc())
    )
    return MyFeedbackList(
        items=[MyFeedbackItem.model_validate(row, from_attributes=True) for row in rows]
    )


@router.post("", status_code=201)
async def send_feedback(
    payload: FeedbackCreate, request: Request, session: SessionDep, user: CurrentUserDep
) -> FeedbackSent:
    """Stores a New Feedback. 403 `feedback_not_allowed` unless the User
    may send Feedback (an Admin always may); 429 `feedback_rate_limited`
    after 10 within a rolling 24 hours."""
    if not user.may_send_feedback:
        raise APIError(403, "feedback_not_allowed", "Sending feedback is not enabled for you")
    now = request.app.state.clock()
    recent = await session.scalar(
        select(func.count())
        .select_from(Feedback)
        .where(Feedback.user_id == user.id, Feedback.created_at > now - RATE_WINDOW)
    )
    if (recent or 0) >= RATE_LIMIT:
        raise APIError(
            429, "feedback_rate_limited", "You have sent a lot of feedback today; try again later"
        )
    context = payload.context
    feedback = Feedback(
        user_id=user.id,
        kind=payload.kind,
        description=payload.description,
        status="new",
        created_at=now,
        app_version=context.app_version,
        route=context.route,
        user_agent=context.user_agent,
        viewport_width=context.viewport.width,
        viewport_height=context.viewport.height,
        client_time=context.client_time,
    )
    session.add(feedback)
    await session.commit()
    return FeedbackSent(
        id=feedback.id, kind=feedback.kind, status=feedback.status, created_at=feedback.created_at
    )
