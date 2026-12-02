"""Assisted Capture's parse step (ADR 0005, as amended; issue #43).

Assist has no provider of its own: it sends one structured
`/chat/completions` request to the Assistant's configured provider and model
(ADR 0009), through the Assistant's own `_post_completion`. That request
never raises. Any failure (unreachable provider, non-200, timeout, a
malformed or wrongly shaped response) degrades to "nothing extracted", so
the caller always has plain capture to fall back to.

English and Spanish are equally first-class extraction inputs (issue #46):
`_EXTRACTION_SYSTEM_PROMPT` asks for phrases verbatim in whichever language
the text itself uses, and the deterministic resolvers it feeds
(app.date_phrase, app.recurrence_phrase, app.reminder_phrase,
app.priority_phrase) each recognize the Spanish equivalents of every English
phrase shape they understand.
"""

import json
from typing import TypedDict

import httpx

from app.assistant_chat import _post_completion


class CaptureExtraction(TypedDict):
    """The shape `parse_capture_extraction` returns on success — every
    field the model is asked for, already type-checked."""

    title: str
    date_phrase: str | None
    recurrence_phrase: str | None
    reminder_phrase: str | None
    list_phrase: str | None
    tag_phrases: list[str]
    priority_phrase: str | None


# A parse blocks one Quick-Add submission, so it gets only a few seconds,
# per ADR 0005's "Assist only ever adds value, never subtracts it": a
# client-enforced timeout on the frontend backs this up independently.
_PARSE_TIMEOUT_SECONDS = 6.0

# A strict structured-output schema (ADR 0005: the model extracts intent
# only, never computes a date itself). A null date_phrase means the text has no
# date/time in it at all — distinct from an unparseable phrase, which
# app.date_phrase.resolve_date_phrase discovers on the code side.
_EXTRACTION_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "date_phrase": {"type": ["string", "null"]},
        "recurrence_phrase": {"type": ["string", "null"]},
        "reminder_phrase": {"type": ["string", "null"]},
        "list_phrase": {"type": ["string", "null"]},
        "tag_phrases": {"type": "array", "items": {"type": "string"}},
        "priority_phrase": {"type": ["string", "null"]},
    },
    "required": [
        "title",
        "date_phrase",
        "recurrence_phrase",
        "reminder_phrase",
        "list_phrase",
        "tag_phrases",
        "priority_phrase",
    ],
    "additionalProperties": False,
}

_EXTRACTION_SYSTEM_PROMPT = (
    "Extract a task title, a date/time phrase, a recurrence phrase, a "
    "reminder phrase, a list name phrase, tag name phrases, and a priority "
    'phrase from the user\'s free text. "title" is the text with any '
    "date/time phrase removed, otherwise the original text unchanged — "
    'every other phrase stays in the title. "date_phrase" is the exact '
    "substring naming a date or time (e.g. 'tomorrow', 'next friday', "
    "'tuesday 3pm'), or null if the text names no date or time. "
    '"recurrence_phrase" is the exact substring naming a repeating schedule '
    "(e.g. 'every month on the 1st', 'weekly'), or null if the text names "
    'none. "reminder_phrase" is the exact substring asking to be reminded '
    "ahead of the task's date (e.g. 'remind me the day before', '1 hour "
    'before\'), or null if the text names none. "list_phrase" is the '
    "exact substring naming the list or folder the task belongs in (e.g. "
    "'errands' from 'in my errands list'), or null if the text names none. "
    '"tag_phrases" is every exact substring naming a tag or label the task '
    "should be filed under (e.g. 'urgent' from 'tag it urgent'), or an "
    'empty list if the text names none. "priority_phrase" is the exact '
    "substring naming how urgent or important the task is (e.g. 'high "
    "priority', 'urgent', 'low'), or null if the text names none. Never "
    "invent a phrase that isn't in the text, and never compute or output "
    "an actual date, RRULE, offset, or decide whether a list/tag/priority "
    "name actually exists — only ever extract what the text itself says. "
    "The text may be in English or Spanish; extract every phrase verbatim "
    "in whichever language it appears in the text — never translate it."
)


async def parse_capture_extraction(
    base_url: str, model: str, api_key: str, text: str
) -> CaptureExtraction | None:
    """Assisted Capture's one-shot extraction (issue #43): asks the
    Assistant's provider for a strict JSON object of verbatim phrases.
    Returns None on any failure (unreachable, non-200, malformed JSON, or a
    response shaped unlike the schema asked for) so the caller always has a
    plain-capture fallback to degrade to.

    Deliberately takes no local date or timezone: the model is only ever
    asked to lift the date/time phrase out of the text verbatim, never to
    resolve it, so it has nothing to resolve it against. The caller
    (app.routers.v1.assist.parse_capture) is what has the client's
    local_date/time_zone, and passes them only to
    app.date_phrase.resolve_date_phrase — deterministic code, per ADR 0005.
    """
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": _EXTRACTION_SYSTEM_PROMPT},
            {"role": "user", "content": text},
        ],
        "response_format": {
            "type": "json_schema",
            "json_schema": {
                "name": "capture_extraction",
                "schema": _EXTRACTION_SCHEMA,
                "strict": True,
            },
        },
    }
    async with httpx.AsyncClient(base_url=base_url, timeout=_PARSE_TIMEOUT_SECONDS) as client:
        message = await _post_completion(client, api_key, payload, _PARSE_TIMEOUT_SECONDS)
    content = message.get("content") if message else None
    if not isinstance(content, str):
        return None
    try:
        extracted = json.loads(content)
    except ValueError:
        return None
    if not isinstance(extracted, dict):
        return None
    title = extracted.get("title")
    date_phrase = extracted.get("date_phrase")
    recurrence_phrase = extracted.get("recurrence_phrase")
    reminder_phrase = extracted.get("reminder_phrase")
    list_phrase = extracted.get("list_phrase")
    tag_phrases = extracted.get("tag_phrases")
    priority_phrase = extracted.get("priority_phrase")
    if not isinstance(title, str):
        return None
    for field in (date_phrase, recurrence_phrase, reminder_phrase, list_phrase, priority_phrase):
        if field is not None and not isinstance(field, str):
            return None
    if not isinstance(tag_phrases, list) or not all(isinstance(item, str) for item in tag_phrases):
        return None
    return {
        "title": title,
        "date_phrase": date_phrase,
        "recurrence_phrase": recurrence_phrase,
        "reminder_phrase": reminder_phrase,
        "list_phrase": list_phrase,
        "tag_phrases": tag_phrases,
        "priority_phrase": priority_phrase,
    }
