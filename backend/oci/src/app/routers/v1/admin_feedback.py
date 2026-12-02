"""The Admin Feedback inbox (ADR 0023, issue #620).

Every Admin reads every User's Feedback, so these routes deliberately
query across reporters (`models.Feedback` is not an owned resource). All
of them sit behind `require_admin`. The draft (#621) is the only thing an Admin changes here.
"""

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select

from app.crypto import decrypt_credential
from app.current_user import require_admin
from app.db import SessionDep
from app.errors import APIError, NotFoundError
from app.feedback_rewrite import rewrite_feedback
from app.models import Feedback, FeedbackScreenshot, User
from app.routers.v1.feedback import ScreenshotRead, Viewport
from app.user_settings import CurrentUserSettings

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


TITLE_LENGTH = 256


class Draft(BaseModel):
    """The Admin's draft of the future GitHub issue. `edited` is False while
    it is still derived from the original Feedback."""

    title: str
    body: str
    kind: Literal["bug", "feature_request"]
    edited: bool


class DraftInput(BaseModel):
    title: str = Field(max_length=TITLE_LENGTH)
    body: str
    kind: Literal["bug", "feature_request"]

    @field_validator("title")
    @classmethod
    def _title_not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("title must not be blank")
        return value


def _original_title(description: str) -> str:
    first_line = next((line.strip() for line in description.splitlines() if line.strip()), "")
    return first_line[:TITLE_LENGTH]


def _draft_of(feedback: Feedback) -> Draft:
    if feedback.draft_title is None or feedback.draft_body is None or feedback.draft_kind is None:
        return Draft(
            title=_original_title(feedback.description),
            body=feedback.description,
            kind=feedback.kind,
            edited=False,
        )
    return Draft(
        title=feedback.draft_title,
        body=feedback.draft_body,
        kind=feedback.draft_kind,
        edited=True,
    )


async def _open_feedback(session: SessionDep, feedback_id: int) -> Feedback:
    feedback = await session.get(Feedback, feedback_id)
    if feedback is None:
        raise NotFoundError("Feedback not found")
    return feedback


def _editable(feedback: Feedback) -> None:
    if feedback.status == "posted":
        raise APIError(409, "feedback_locked", "Posted Feedback can no longer be changed")


@router.get("/{feedback_id}/draft")
async def read_draft(feedback_id: int, session: SessionDep) -> Draft:
    return _draft_of(await _open_feedback(session, feedback_id))


@router.put("/{feedback_id}/draft")
async def save_draft(feedback_id: int, payload: DraftInput, session: SessionDep) -> Draft:
    """Saves the draft; the original description and kind never change."""
    feedback = await _open_feedback(session, feedback_id)
    _editable(feedback)
    feedback.draft_title = payload.title
    feedback.draft_body = payload.body
    feedback.draft_kind = payload.kind
    await session.commit()
    return _draft_of(feedback)


@router.delete("/{feedback_id}/draft")
async def reset_draft(feedback_id: int, session: SessionDep) -> Draft:
    """Discards the edits: the draft reads from the original again."""
    feedback = await _open_feedback(session, feedback_id)
    _editable(feedback)
    feedback.draft_title = None
    feedback.draft_body = None
    feedback.draft_kind = None
    await session.commit()
    return _draft_of(feedback)


@router.post("/{feedback_id}/rewrite")
async def rewrite_draft(
    feedback_id: int,
    request: Request,
    session: SessionDep,
    user_settings: CurrentUserSettings,
) -> Draft:
    """Rewrite with AI (#618): the clicking Admin's own Assistant provider
    replaces the draft's title and body; the original and the draft's kind
    are untouched. Text only: no screenshots are sent."""
    feedback = await _open_feedback(session, feedback_id)
    _editable(feedback)
    base_url = user_settings.assistant_base_url
    model = user_settings.assistant_model
    encrypted = user_settings.encrypted_assistant_api_key
    api_key = None
    if encrypted is not None:
        assert request.app.state.settings.app_master_key is not None
        try:
            api_key = decrypt_credential(encrypted, key=request.app.state.settings.app_master_key)
        except ValueError:
            api_key = None
    if not base_url or not model or api_key is None:
        raise APIError(
            409, "assistant_not_configured", "Set up your Assistant provider to rewrite with AI"
        )
    current = _draft_of(feedback)
    title, body = await rewrite_feedback(
        base_url,
        model,
        api_key,
        kind=current.kind,
        description=feedback.description,
        context={
            "app_version": feedback.app_version,
            "route": feedback.route,
            "user_agent": feedback.user_agent,
            "viewport": {"width": feedback.viewport_width, "height": feedback.viewport_height},
            "client_time": feedback.client_time.isoformat(),
        },
    )
    feedback.draft_title = title
    feedback.draft_body = body
    feedback.draft_kind = current.kind
    await session.commit()
    return _draft_of(feedback)
