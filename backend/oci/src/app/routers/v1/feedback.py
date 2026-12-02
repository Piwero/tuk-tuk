"""Users send Feedback (ADR 0023, issue #614).

Feedback is not an owned resource (see `models.Feedback`): the reporter is
the explicit `user_id`, and this router only ever writes the signed-in
User's own.
"""

from datetime import datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Request, Response
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy import func, select
from starlette.datastructures import UploadFile

from app.current_user import CurrentUserDep
from app.db import SessionDep
from app.errors import APIError, NotFoundError
from app.feedback_retention import purge_expired_screenshots
from app.models import Feedback, FeedbackScreenshot

router = APIRouter(prefix="/api/v1/feedback", tags=["feedback"])

RATE_LIMIT = 10
RATE_WINDOW = timedelta(hours=24)
MAX_DESCRIPTION_LENGTH = 5000
MAX_SCREENSHOTS = 3
MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024


def sniff_image_type(data: bytes) -> str | None:
    """The image type of `data` by its content, never by what the client
    called it; None unless PNG, JPEG or WebP."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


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


class ScreenshotRead(BaseModel):
    id: int
    content_type: str
    size: int
    # True once the retention purge (#619) deleted its bytes.
    expired: bool = False


class FeedbackSent(BaseModel):
    id: int
    kind: str
    status: str
    created_at: datetime
    screenshots: list[ScreenshotRead]


async def _read_submission(request: Request) -> tuple[FeedbackCreate, list[bytes]]:
    """A JSON body (text only), or multipart/form-data: a `payload` field
    holding that JSON plus up to 3 `screenshots` files."""
    images: list[bytes] = []
    try:
        content_type = request.headers.get("content-type", "")
        if content_type.startswith(("multipart/form-data", "application/x-www-form-urlencoded")):
            form = await request.form()
            raw = form.get("payload")
            if not isinstance(raw, str):
                raise ValueError("payload is required")
            uploads = [part for part in form.getlist("screenshots") if isinstance(part, UploadFile)]
            if len(uploads) > MAX_SCREENSHOTS:
                raise APIError(
                    422,
                    "too_many_screenshots",
                    f"Attach at most {MAX_SCREENSHOTS} screenshots",
                )
            for upload in uploads:
                data = await upload.read(MAX_SCREENSHOT_BYTES + 1)
                if len(data) > MAX_SCREENSHOT_BYTES:
                    raise APIError(
                        413, "screenshot_too_large", "Each screenshot must be 5 MB or smaller"
                    )
                if sniff_image_type(data) is None:
                    raise APIError(
                        422,
                        "screenshot_type_not_allowed",
                        "Screenshots must be PNG, JPEG or WebP images",
                    )
                images.append(data)
            return FeedbackCreate.model_validate_json(raw), images
        return FeedbackCreate.model_validate(await request.json()), images
    except ValidationError as err:
        raise RequestValidationError(err.errors(include_url=False, include_context=False)) from err
    except ValueError as err:
        raise APIError(422, "invalid_feedback", str(err) or "Invalid feedback") from err


class MyFeedbackItem(BaseModel):
    id: int
    kind: str
    status: str
    created_at: datetime
    description: str
    dismissal_reason: str | None
    resolved_at: datetime | None
    issue_number: int | None
    issue_url: str | None
    screenshots_expired: bool


class MyFeedbackList(BaseModel):
    items: list[MyFeedbackItem]


@router.get("")
async def list_my_feedback(
    request: Request, session: SessionDep, user: CurrentUserDep
) -> MyFeedbackList:
    """The signed-in User's own Feedback, newest first. Read-only, and open
    to a User whose access was revoked. Feedback is not owner-filtered, so
    this filters on `user_id` explicitly. Expired screenshots are purged
    first (#619)."""
    await purge_expired_screenshots(request, session)
    rows = await session.scalars(
        select(Feedback)
        .where(Feedback.user_id == user.id)
        .order_by(Feedback.created_at.desc(), Feedback.id.desc())
    )
    feedbacks = list(rows)
    expired_ids = set(
        await session.scalars(
            select(FeedbackScreenshot.feedback_id)
            .where(
                FeedbackScreenshot.feedback_id.in_([f.id for f in feedbacks]),
                FeedbackScreenshot.data.is_(None),
            )
            .distinct()
        )
    )
    return MyFeedbackList(
        items=[
            MyFeedbackItem(
                **{
                    name: getattr(row, name)
                    for name in MyFeedbackItem.model_fields
                    if name != "screenshots_expired"
                },
                screenshots_expired=row.id in expired_ids,
            )
            for row in feedbacks
        ]
    )


@router.post("", status_code=201)
async def send_feedback(
    request: Request, session: SessionDep, user: CurrentUserDep
) -> FeedbackSent:
    """Stores a New Feedback. 403 `feedback_not_allowed` unless the User
    may send Feedback (an Admin always may); 429 `feedback_rate_limited`
    after 10 within a rolling 24 hours.

    Screenshots (#615) travel as multipart: more than 3 is 422
    `too_many_screenshots`, one over 5 MB is 413 `screenshot_too_large`,
    and one that is not PNG, JPEG or WebP by content is 422
    `screenshot_type_not_allowed`. Nothing is stored unless all pass."""
    if not user.may_send_feedback:
        raise APIError(403, "feedback_not_allowed", "Sending feedback is not enabled for you")
    payload, images = await _read_submission(request)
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
    await session.flush()
    screenshots = [
        FeedbackScreenshot(
            feedback_id=feedback.id,
            position=position,
            content_type=sniff_image_type(data) or "",
            size=len(data),
            data=data,
        )
        for position, data in enumerate(images)
    ]
    session.add_all(screenshots)
    await session.commit()
    return FeedbackSent(
        id=feedback.id,
        kind=feedback.kind,
        status=feedback.status,
        created_at=feedback.created_at,
        screenshots=[
            ScreenshotRead(id=s.id, content_type=s.content_type, size=s.size) for s in screenshots
        ],
    )


@router.get("/{feedback_id}/screenshots/{screenshot_id}")
async def read_screenshot(
    feedback_id: int,
    screenshot_id: int,
    request: Request,
    session: SessionDep,
    user: CurrentUserDep,
) -> Response:
    """The image itself: only for the reporter and Admins. Anyone else gets
    the same 404 as for an image that does not exist, or whose bytes were
    purged (#619)."""
    await purge_expired_screenshots(request, session)
    row = (
        await session.execute(
            select(FeedbackScreenshot, Feedback.user_id)
            .join(Feedback, Feedback.id == FeedbackScreenshot.feedback_id)
            .where(FeedbackScreenshot.id == screenshot_id, Feedback.id == feedback_id)
        )
    ).one_or_none()
    if row is None or row[0].data is None or not (user.is_admin or row[1] == user.id):
        raise NotFoundError("Screenshot not found")
    screenshot = row[0]
    return Response(
        content=screenshot.data,
        media_type=screenshot.content_type,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=3600",
            "Content-Disposition": "inline",
        },
    )
