"""The Admin Feedback inbox (ADR 0023, issue #620).

Every Admin reads every User's Feedback, so these routes deliberately
query across reporters (`models.Feedback` is not an owned resource). All
of them sit behind `require_admin`. Read-only in this slice.
"""

from datetime import datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import func, select

from app.current_user import require_admin
from app.db import SessionDep
from app.errors import NotFoundError
from app.models import Feedback, FeedbackScreenshot, User
from app.routers.v1.feedback import ScreenshotRead, Viewport

router = APIRouter(
    prefix="/api/v1/admin/feedback",
    tags=["admin-feedback"],
    dependencies=[Depends(require_admin)],
)

PREVIEW_LENGTH = 140


class Reporter(BaseModel):
    id: int
    username: str


class InboxContext(BaseModel):
    app_version: str
    route: str
    user_agent: str
    viewport: Viewport
    client_time: datetime


class InboxItem(BaseModel):
    id: int
    kind: str
    status: str
    reporter: Reporter
    created_at: datetime
    preview: str


class InboxList(BaseModel):
    items: list[InboxItem]


class InboxDetail(BaseModel):
    id: int
    kind: str
    status: str
    reporter: Reporter
    created_at: datetime
    description: str
    context: InboxContext
    screenshots: list[ScreenshotRead]


class NewCount(BaseModel):
    new: int


def _preview(description: str) -> str:
    text = " ".join(description.split())
    return text if len(text) <= PREVIEW_LENGTH else text[: PREVIEW_LENGTH - 1] + "…"


@router.get("")
async def list_feedback(session: SessionDep) -> InboxList:
    """Every User's Feedback, newest first."""
    rows = await session.execute(
        select(Feedback, User.username)
        .join(User, User.id == Feedback.user_id)
        .order_by(Feedback.created_at.desc(), Feedback.id.desc())
    )
    return InboxList(
        items=[
            InboxItem(
                id=feedback.id,
                kind=feedback.kind,
                status=feedback.status,
                reporter=Reporter(id=feedback.user_id, username=username),
                created_at=feedback.created_at,
                preview=_preview(feedback.description),
            )
            for feedback, username in rows
        ]
    )


@router.get("/count")
async def count_new(session: SessionDep) -> NewCount:
    """How many Feedback is still New: the badge on the Admin's menu."""
    new = await session.scalar(
        select(func.count()).select_from(Feedback).where(Feedback.status == "new")
    )
    return NewCount(new=new or 0)


@router.get("/{feedback_id}")
async def read_feedback(feedback_id: int, session: SessionDep) -> InboxDetail:
    row = (
        await session.execute(
            select(Feedback, User.username)
            .join(User, User.id == Feedback.user_id)
            .where(Feedback.id == feedback_id)
        )
    ).one_or_none()
    if row is None:
        raise NotFoundError("Feedback not found")
    feedback, username = row
    screenshots = await session.scalars(
        select(FeedbackScreenshot)
        .where(FeedbackScreenshot.feedback_id == feedback_id)
        .order_by(FeedbackScreenshot.position)
    )
    return InboxDetail(
        id=feedback.id,
        kind=feedback.kind,
        status=feedback.status,
        reporter=Reporter(id=feedback.user_id, username=username),
        created_at=feedback.created_at,
        description=feedback.description,
        context=InboxContext(
            app_version=feedback.app_version,
            route=feedback.route,
            user_agent=feedback.user_agent,
            viewport=Viewport(width=feedback.viewport_width, height=feedback.viewport_height),
            client_time=feedback.client_time,
        ),
        screenshots=[
            ScreenshotRead(id=s.id, content_type=s.content_type, size=s.size) for s in screenshots
        ],
    )
