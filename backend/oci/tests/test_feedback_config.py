"""FEEDBACK_GITHUB_REPO (ADR 0023, issue #617): no default, `owner/name`."""

import pytest
from pydantic import ValidationError

from app.config import Settings


def test_has_no_default() -> None:
    assert Settings(_env_file=None).feedback_github_repo is None  # type: ignore[call-arg]


def test_an_empty_value_means_unset() -> None:
    settings = Settings(feedback_github_repo="", _env_file=None)  # type: ignore[call-arg]
    assert settings.feedback_github_repo is None


def test_accepts_owner_slash_name() -> None:
    settings = Settings(feedback_github_repo="piwero/tuk-tuk", _env_file=None)  # type: ignore[call-arg]
    assert settings.feedback_github_repo == "piwero/tuk-tuk"


@pytest.mark.parametrize("value", ["tuk-tuk", "a/b/c", "/name", "owner/", "ow ner/x"])
def test_rejects_anything_else(value: str) -> None:
    with pytest.raises(ValidationError):
        Settings(feedback_github_repo=value, _env_file=None)  # type: ignore[call-arg]
