"""Rewrite with AI for Feedback drafts (ADR 0023, issue #618).

One structured `/chat/completions` call to the clicking Admin's own
Assistant provider (ADR 0009/0022), through the Assistant's
`_post_completion`. It sends text only (kind, description, captured
context), never images, and tells the model to strip personal data because
the result may be posted to a public repository.

Unlike Assist, there is no plain fallback to degrade to, so every failure
raises an `APIError` (502 `assistant_failed`) for the Admin to see.
"""

import json
from typing import Any

import httpx

from app.assistant_chat import _post_completion
from app.errors import APIError

_TIMEOUT_SECONDS = 30.0
_MAX_TITLE = 256

_SCHEMA = {
    "type": "object",
    "properties": {"title": {"type": "string"}, "body": {"type": "string"}},
    "required": ["title", "body"],
    "additionalProperties": False,
}

_SYSTEM_PROMPT = (
    "Rewrite a user's feedback about the tuk-tuk app into a GitHub issue. "
    'Return a short, specific "title" and a Markdown "body". '
    'For a "bug", the body has these sections: Summary, Steps to reproduce, '
    "Expected vs actual, Acceptance criteria. "
    'For a "feature_request", the body has these sections: Problem, '
    "Proposal, Acceptance criteria. "
    "Use only what the feedback and its captured context say; where a "
    "section has nothing to go on, write a short placeholder asking for the "
    "missing detail instead of inventing it. "
    "The issue will be published in a public repository, so remove all "
    "personal data: names, usernames, email addresses, phone numbers, "
    "addresses and anything else that identifies a person. "
    "Write in the language of the feedback."
)


def _failed(reason: str) -> APIError:
    return APIError(502, "assistant_failed", f"The Assistant could not rewrite this: {reason}")


async def rewrite_feedback(
    base_url: str,
    model: str,
    api_key: str,
    *,
    kind: str,
    description: str,
    context: dict[str, Any],
) -> tuple[str, str]:
    """The rewritten (title, body); raises `APIError` on any provider failure."""
    user_text = (
        f"Kind: {kind}\n\nDescription:\n{description}\n\n"
        f"Captured context:\n{json.dumps(context, indent=2)}"
    )
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": _SYSTEM_PROMPT},
            {"role": "user", "content": user_text},
        ],
        "response_format": {
            "type": "json_schema",
            "json_schema": {"name": "feedback_rewrite", "schema": _SCHEMA, "strict": True},
        },
    }
    async with httpx.AsyncClient(base_url=base_url, timeout=_TIMEOUT_SECONDS) as client:
        message = await _post_completion(client, api_key, payload, _TIMEOUT_SECONDS)
    content = message.get("content") if message else None
    if not isinstance(content, str):
        raise _failed("the provider did not answer")
    try:
        result = json.loads(content)
    except ValueError:
        raise _failed("the provider's answer was not JSON") from None
    if not isinstance(result, dict):
        raise _failed("the provider's answer had the wrong shape")
    title, body = result.get("title"), result.get("body")
    if not isinstance(title, str) or not isinstance(body, str) or not title.strip():
        raise _failed("the provider's answer had no title or body")
    return title.strip()[:_MAX_TITLE], body
