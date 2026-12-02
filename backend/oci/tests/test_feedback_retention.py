"""Lazy purge of Feedback screenshots (ADR 0023, issue #619): 90 days after
Feedback was Posted or Dismissed, a read deletes its image bytes. Text,
status and issue link stay. There is no scheduler."""

import json
from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.conftest import FakeClock, FakeGitHubSource, log_in, run_sql
from tests.test_admin_feedback import INBOX, dismiss
from tests.test_feedback import FEEDBACK, SUBMISSION
from tests.test_feedback_posting import configure, post
from tests.test_feedback_screenshots import PNG, submit

PAST = timedelta(days=90, seconds=1)
RECENT = timedelta(days=89)


def sent(client: TestClient) -> tuple[int, str]:
    response = submit(client, ("a.png", PNG, "image/png"))
    assert response.status_code == 201, response.text
    body = response.json()
    return body["id"], f"{FEEDBACK}/{body['id']}/screenshots/{body['screenshots'][0]['id']}"


def later(client: TestClient, clock: FakeClock, delta: timedelta) -> None:
    """Moves the clock on and signs in again: the session would have expired."""
    clock.advance(delta)
    log_in(client)


def stored(database_url: str) -> int:
    rows = run_sql(database_url, "SELECT count(*) FROM feedback_screenshots WHERE data IS NOT NULL")
    return int(rows[0][0])


READS = ["inbox_list", "inbox_detail", "mine", "image"]


def read(client: TestClient, how: str, feedback_id: int, url: str) -> Any:
    return {
        "inbox_list": lambda: client.get(INBOX),
        "inbox_detail": lambda: client.get(f"{INBOX}/{feedback_id}"),
        "mine": lambda: client.get(FEEDBACK),
        "image": lambda: client.get(url),
    }[how]()


class TestPurgingDismissed:
    @pytest.mark.parametrize("how", READS)
    def test_every_read_purges_after_ninety_days(
        self, client: TestClient, fake_clock: FakeClock, database_url: str, how: str
    ) -> None:
        feedback_id, url = sent(client)
        dismiss(client, feedback_id, "Nope")
        later(client, fake_clock, PAST)

        read(client, how, feedback_id, url)

        assert stored(database_url) == 0
        assert client.get(url).status_code == 404

    def test_recent_ones_are_kept(
        self, client: TestClient, fake_clock: FakeClock, database_url: str
    ) -> None:
        feedback_id, url = sent(client)
        dismiss(client, feedback_id)
        later(client, fake_clock, RECENT)

        client.get(INBOX)

        assert stored(database_url) == 1
        assert client.get(url).content == PNG
        detail = client.get(f"{INBOX}/{feedback_id}").json()
        assert detail["screenshots_expired"] is False

    def test_new_ones_are_never_purged(
        self, client: TestClient, fake_clock: FakeClock, database_url: str
    ) -> None:
        _, url = sent(client)
        later(client, fake_clock, timedelta(days=400))

        client.get(INBOX)

        assert stored(database_url) == 1
        assert client.get(url).status_code == 200

    def test_a_reopened_one_keeps_its_images(
        self, client: TestClient, fake_clock: FakeClock, database_url: str
    ) -> None:
        feedback_id, url = sent(client)
        dismiss(client, feedback_id)
        client.post(f"{INBOX}/{feedback_id}/reopen")
        later(client, fake_clock, timedelta(days=400))

        client.get(INBOX)

        assert stored(database_url) == 1
        assert client.get(url).status_code == 200


class TestWhatIsKept:
    def test_text_status_and_metadata_stay_and_the_detail_says_expired(
        self, client: TestClient, fake_clock: FakeClock
    ) -> None:
        feedback_id, _ = sent(client)
        dismiss(client, feedback_id, "Nope")
        later(client, fake_clock, PAST)

        detail = client.get(f"{INBOX}/{feedback_id}").json()

        assert detail["status"] == "dismissed"
        assert detail["dismissal_reason"] == "Nope"
        assert detail["description"]
        assert detail["screenshots_expired"] is True
        assert [(s["content_type"], s["size"], s["expired"]) for s in detail["screenshots"]] == [
            ("image/png", len(PNG), True)
        ]

    def test_my_feedback_says_expired_too(self, client: TestClient, fake_clock: FakeClock) -> None:
        feedback_id, _ = sent(client)
        dismiss(client, feedback_id)
        later(client, fake_clock, PAST)

        [item] = client.get(FEEDBACK).json()["items"]

        assert item["screenshots_expired"] is True

    def test_feedback_without_screenshots_is_never_expired(
        self, client: TestClient, fake_clock: FakeClock
    ) -> None:
        response = client.post(FEEDBACK, json=SUBMISSION)
        dismiss(client, response.json()["id"])
        later(client, fake_clock, PAST)

        [item] = client.get(FEEDBACK).json()["items"]

        assert item["screenshots_expired"] is False
        assert json.dumps(item)


class TestPurgingPosted:
    def test_posted_feedback_is_purged_and_keeps_its_issue_link(
        self,
        client: TestClient,
        fake_clock: FakeClock,
        fake_github_source: FakeGitHubSource,
        database_url: str,
    ) -> None:
        configure(client, fake_github_source)
        feedback_id, url = sent(client)
        assert post(client, feedback_id).status_code == 200
        later(client, fake_clock, PAST)

        detail = client.get(f"{INBOX}/{feedback_id}").json()

        assert stored(database_url) == 0
        assert detail["status"] == "posted"
        assert detail["issue_url"]
        assert detail["screenshots_expired"] is True
        assert client.get(url).status_code == 404
