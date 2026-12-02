"""Assist's on/off switch, availability probe, and Assisted Capture's parse
step (ADR 0005, as amended; issues #42, #43).

Assist has no provider or model of its own: it calls the Assistant's
(app.routers.v1.assistant), and the only thing it stores is whether the
user has switched it on. The switch is independent of the Assistant
section's visibility toggle, since hiding the Assistant page shouldn't stop
Quick-Add from parsing.

The status probe is the foundation every Assist feature rides on: the
frontend polls it on load and on window refocus and renders no AI
affordance anywhere until it reports available: true, meaning switched on
*and* the Assistant's provider is configured and reachable.
"""

import re
from collections.abc import Callable
from datetime import date, datetime

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from app.assist import parse_capture_extraction
from app.assistant_provider import assistant_available
from app.config import Settings
from app.crypto import decrypt_credential
from app.date_phrase import resolve_date_phrase
from app.db import SessionDep
from app.models import UserSettings
from app.name_phrase import resolve_name_phrase
from app.priority_phrase import resolve_priority_phrase
from app.recurrence_phrase import resolve_recurrence_phrase
from app.reminder_phrase import resolve_reminder_phrase
from app.schemas import Priority
from app.user_settings import CurrentUserSettings

router = APIRouter(prefix="/api/v1/assist", tags=["assist"])


class AssistStatus(BaseModel):
    available: bool


class AssistConfig(BaseModel):
    enabled: bool


def _provider(settings: Settings, user_settings: UserSettings) -> tuple[str, str, str] | None:
    """The Assistant's (base_url, model, api_key), or None when Assist is
    switched off or the Assistant isn't fully configured. A key that no
    longer decrypts counts as not configured, as it does for the Assistant."""
    base_url = user_settings.assistant_base_url
    model = user_settings.assistant_model
    encrypted = user_settings.encrypted_assistant_api_key
    if not user_settings.assist_enabled or not base_url or not model or encrypted is None:
        return None
    assert settings.app_master_key is not None  # app.main refuses to start without it
    try:
        api_key = decrypt_credential(encrypted, key=settings.app_master_key)
    except ValueError:
        return None
    return base_url, model, api_key


@router.get("/status")
async def assist_status(request: Request, user_settings: CurrentUserSettings) -> AssistStatus:
    provider = _provider(request.app.state.settings, user_settings)
    if provider is None:
        return AssistStatus(available=False)
    return AssistStatus(available=await assistant_available(*provider))


@router.get("/config")
async def read_assist_config(user_settings: CurrentUserSettings) -> AssistConfig:
    return AssistConfig(enabled=user_settings.assist_enabled)


@router.put("/config")
async def update_assist_config(
    payload: AssistConfig, session: SessionDep, user_settings: CurrentUserSettings
) -> AssistConfig:
    user_settings.assist_enabled = payload.enabled
    await session.commit()
    return AssistConfig(enabled=user_settings.assist_enabled)


class ParseCaptureRequest(BaseModel):
    text: str = Field(min_length=1, max_length=500)
    # The caller's own local day and IANA timezone — the date phrase (e.g.
    # "tuesday 3pm") is meaningless without them, and resolving it is always
    # done here in code, never by the model (ADR 0005).
    local_date: date
    time_zone: str = Field(min_length=1, max_length=64)
    # The user's existing List/Tag names (issue #45) — the only legal
    # values a list_phrase/tag_phrases match can resolve to. Matching
    # happens here, never in the model, so a name that isn't in this list
    # can never come back on the draft (CONTEXT.md: "only existing Lists
    # and Tags are matched, never invented").
    list_names: list[str] = Field(default_factory=list)
    tag_names: list[str] = Field(default_factory=list)


class ParseCaptureDraft(BaseModel):
    title: str
    due_date: datetime | None
    is_all_day: bool
    # Set alongside a non-null due_date so the frontend's confirm step can
    # create the Task with the same timezone it was resolved against; null
    # whenever due_date is, including every fallback path.
    time_zone: str | None
    # RRULE content (app.recurrence) and reminder offsets (app.models.Task.
    # reminders), resolved from recurrence_phrase/reminder_phrase (issue
    # #44). Both require a resolved due_date to attach to — a Task without a
    # date can't recur or hold reminders (app.recurrence, app.schemas) — so
    # neither is ever set alongside a null due_date.
    recurrence: str | None
    reminders: list[str]
    # A matched existing List name, matched existing Tag names, and a
    # resolved Priority level (issue #45) — unlike due_date/recurrence/
    # reminders, none of these require a resolved date, since filing a Task
    # is independent of scheduling it.
    list_name: str | None
    tag_names: list[str]
    priority: Priority | None


def _strip_phrase(title: str, phrase: str) -> str:
    """Removes the first case-insensitive occurrence of `phrase` from
    `title` and collapses the whitespace left behind; a phrase the model
    claimed was in the title but isn't leaves the title unchanged."""
    stripped = re.sub(re.escape(phrase), "", title, count=1, flags=re.IGNORECASE)
    return " ".join(stripped.split())


def _resolve_and_strip(
    phrase: str | None, resolver: Callable[[str], str | None], title: str
) -> tuple[str | None, str]:
    """The shared shape behind resolving a recurrence/reminder phrase: only
    a phrase that both exists and resolves gets stripped out of the title —
    an unresolvable one leaves its words in place rather than blocking the
    draft. Returns (resolved value or None, possibly-stripped title)."""
    if not phrase:
        return None, title
    resolved = resolver(phrase)
    if resolved is None:
        return None, title
    return resolved, _strip_phrase(title, phrase)


@router.post("/parse-capture")
async def parse_capture(
    payload: ParseCaptureRequest, request: Request, user_settings: CurrentUserSettings
) -> ParseCaptureDraft:
    """Assisted Capture's parse step (ADR 0005; issues #43, #44, #45): one
    stateless extraction plus deterministic date, recurrence, reminder,
    list, tag, and priority resolution, for Quick-Add's single confirmation
    beat. Assist only ever adds value, never subtracts it — Assist switched
    off, an unconfigured or unreachable Assistant provider, a parse
    failure, an empty extraction, an empty residual title, or an
    unresolvable phrase all degrade towards the text exactly as typed, with
    no error. Recurrence and reminder phrases are only ever resolved
    against a Task that also has a resolved date (a dateless Task can't
    recur or hold reminders); an unresolvable phrase of either kind simply
    leaves its words in the title rather than blocking the draft.
    """
    plain_capture = ParseCaptureDraft(
        title=payload.text,
        due_date=None,
        is_all_day=False,
        time_zone=None,
        recurrence=None,
        reminders=[],
        list_name=None,
        tag_names=[],
        priority=None,
    )
    provider = _provider(request.app.state.settings, user_settings)
    if provider is None:
        return plain_capture

    extraction = await parse_capture_extraction(*provider, payload.text)
    if extraction is None:
        return plain_capture

    title = (extraction["title"] or "").strip() or payload.text

    # List/Tag/Priority filing is independent of scheduling — resolved (and
    # stripped from the title) regardless of whether a date phrase resolves
    # below, unlike recurrence/reminders which require a due_date to attach
    # to.
    list_name, title = _resolve_and_strip(
        extraction["list_phrase"],
        lambda phrase: resolve_name_phrase(phrase, payload.list_names),
        title,
    )
    matched_tag_names: list[str] = []
    for tag_phrase in extraction["tag_phrases"]:
        match = resolve_name_phrase(tag_phrase, payload.tag_names)
        if match is not None and match not in matched_tag_names:
            matched_tag_names.append(match)
            title = _strip_phrase(title, tag_phrase)
    priority, title = _resolve_and_strip(
        extraction["priority_phrase"], resolve_priority_phrase, title
    )

    date_phrase = extraction["date_phrase"]
    resolved = (
        resolve_date_phrase(date_phrase, payload.local_date, payload.time_zone)
        if date_phrase
        else None
    )
    if resolved is None:
        return ParseCaptureDraft(
            title=title,
            due_date=None,
            is_all_day=False,
            time_zone=None,
            recurrence=None,
            reminders=[],
            list_name=list_name,
            tag_names=matched_tag_names,
            priority=priority,
        )
    due_date, is_all_day = resolved

    recurrence, title = _resolve_and_strip(
        extraction["recurrence_phrase"], resolve_recurrence_phrase, title
    )

    reminder, title = _resolve_and_strip(
        extraction["reminder_phrase"], resolve_reminder_phrase, title
    )
    reminders = [] if reminder is None else [reminder]

    return ParseCaptureDraft(
        title=title,
        due_date=due_date,
        is_all_day=is_all_day,
        time_zone=payload.time_zone,
        recurrence=recurrence,
        reminders=reminders,
        list_name=list_name,
        tag_names=matched_tag_names,
        priority=priority,
    )
