"""The Admin Feedback inbox (ADR 0023, issue #620): every Admin reads every
User's Feedback; nobody else gets in."""

import pytest
from fastapi.testclient import TestClient
from httpx import Response

from tests.conftest import log_in, run_sql
from tests.test_feedback import FEEDBACK, PASSWORD, SUBMISSION, USERS, allow, member_client

INBOX = "/api/v1/admin/feedback"
INBOX_ENDPOINTS = [
    ("GET", INBOX),
    ("GET", f"{INBOX}/1"),
    ("GET", f"{INBOX}/count"),
    ("POST", f"{INBOX}/1/dismiss"),
    ("POST", f"{INBOX}/1/reopen"),
]


def two_reporters(client: TestClient) -> tuple[int, TestClient]:
    """The Admin and Bea each send one Feedback; returns Bea's id and client."""
    bea_id, bea = member_client(client)
    allow(client, bea_id)
    assert client.post(FEEDBACK, json=SUBMISSION).status_code == 201
    long_text = "Bea's report. " + "y" * 400
    sent = bea.post(
        FEEDBACK, json=SUBMISSION | {"kind": "feature_request", "description": long_text}
    )
    assert sent.status_code == 201
    return bea_id, bea


class TestNonAdmins:
    @pytest.mark.parametrize(("method", "path"), INBOX_ENDPOINTS)
    def test_are_refused_everywhere(self, client: TestClient, method: str, path: str) -> None:
        bea_id, bea = member_client(client)
        allow(client, bea_id)
        bea.post(FEEDBACK, json=SUBMISSION)

        response = bea.request(method, path)

        assert response.status_code == 403
        assert response.json()["error"]["code"] == "admin_required"


class TestTheInbox:
    def test_lists_every_users_feedback_newest_first(self, client: TestClient) -> None:
        bea_id, _ = two_reporters(client)

        items = client.get(INBOX).json()["items"]

        assert [(i["kind"], i["reporter"]["username"], i["status"]) for i in items] == [
            ("feature_request", "bea", "new"),
            ("bug", "admin", "new"),
        ]
        assert items[0]["reporter"]["id"] == bea_id

    def test_previews_a_long_description(self, client: TestClient) -> None:
        two_reporters(client)

        items = client.get(INBOX).json()["items"]

        assert items[1]["preview"] == "The timer froze."
        assert items[0]["preview"].startswith("Bea's report. yyy")
        assert len(items[0]["preview"]) < 200
        assert "description" not in items[0]

    def test_another_admin_sees_the_same_inbox(self, client: TestClient) -> None:
        bea_id, _ = two_reporters(client)
        client.patch(f"{USERS}/{bea_id}", json={"is_admin": True})
        second_admin = TestClient(client.app)
        log_in(second_admin, "bea", PASSWORD)

        assert len(second_admin.get(INBOX).json()["items"]) == 2

    def test_counts_only_new_feedback(self, client: TestClient, database_url: str) -> None:
        two_reporters(client)
        assert client.get(f"{INBOX}/count").json() == {"new": 2}

        run_sql(database_url, "UPDATE feedback SET status = 'dismissed' WHERE id = 1")

        assert client.get(f"{INBOX}/count").json() == {"new": 1}


class TestTheDetail:
    def test_shows_the_description_and_captured_context(self, client: TestClient) -> None:
        bea_id, _ = two_reporters(client)
        newest = client.get(INBOX).json()["items"][0]["id"]

        detail = client.get(f"{INBOX}/{newest}").json()

        assert detail["description"].startswith("Bea's report.")
        assert detail["reporter"] == {"id": bea_id, "username": "bea"}
        assert detail["context"] == {
            "app_version": "3.8.7",
            "route": "/settings/account",
            "user_agent": "Mozilla/5.0 Test",
            "viewport": {"width": 390, "height": 844},
            "client_time": "2026-05-01T07:30:00Z",
        }
        assert detail["status"] == "new"

    def test_an_unknown_id_is_404(self, client: TestClient) -> None:
        assert client.get(f"{INBOX}/999").status_code == 404


def dismiss(client: TestClient, feedback_id: int, reason: str | None = None) -> Response:
    return client.post(f"{INBOX}/{feedback_id}/dismiss", json={"reason": reason})


class TestDismissing:
    def test_dismisses_with_a_reason(self, client: TestClient) -> None:
        two_reporters(client)

        response = dismiss(client, 1, "Duplicate of the timer bug")

        assert response.status_code == 200, response.text
        body = response.json()
        assert (body["status"], body["dismissal_reason"]) == (
            "dismissed",
            "Duplicate of the timer bug",
        )
        assert body["resolved_at"] is not None
        assert client.get(f"{INBOX}/1").json()["status"] == "dismissed"
        assert client.get(f"{INBOX}/count").json() == {"new": 1}

    def test_the_reason_is_optional(self, client: TestClient) -> None:
        two_reporters(client)

        body = dismiss(client, 1).json()

        assert (body["status"], body["dismissal_reason"]) == ("dismissed", None)

    def test_a_blank_reason_is_no_reason(self, client: TestClient) -> None:
        two_reporters(client)

        assert dismiss(client, 1, "   ").json()["dismissal_reason"] is None

    def test_the_inbox_lists_the_status_and_reason(self, client: TestClient) -> None:
        two_reporters(client)
        dismiss(client, 1, "Not a bug")

        items = {i["id"]: i for i in client.get(INBOX).json()["items"]}

        assert (items[1]["status"], items[1]["dismissal_reason"]) == ("dismissed", "Not a bug")
        assert items[2]["dismissal_reason"] is None

    def test_a_dismissed_item_cannot_be_dismissed_again(self, client: TestClient) -> None:
        two_reporters(client)
        dismiss(client, 1, "first")

        response = dismiss(client, 1, "second")

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "feedback_not_new"
        assert client.get(f"{INBOX}/1").json()["dismissal_reason"] == "first"

    def test_an_unknown_id_is_404(self, client: TestClient) -> None:
        assert dismiss(client, 999).status_code == 404


class TestReopening:
    def test_sets_it_back_to_new_and_forgets_the_dismissal(self, client: TestClient) -> None:
        two_reporters(client)
        dismiss(client, 1, "Not a bug")

        response = client.post(f"{INBOX}/1/reopen")

        assert response.status_code == 200, response.text
        body = response.json()
        assert (body["status"], body["dismissal_reason"], body["resolved_at"]) == (
            "new",
            None,
            None,
        )
        assert client.get(f"{INBOX}/count").json() == {"new": 2}

    def test_can_be_dismissed_again_after_reopening(self, client: TestClient) -> None:
        two_reporters(client)
        dismiss(client, 1, "Not a bug")
        client.post(f"{INBOX}/1/reopen")

        assert dismiss(client, 1, "Still not").json()["dismissal_reason"] == "Still not"

    def test_a_new_item_cannot_be_reopened(self, client: TestClient) -> None:
        two_reporters(client)

        response = client.post(f"{INBOX}/1/reopen")

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "feedback_not_dismissed"

    def test_a_posted_item_is_locked(self, client: TestClient, database_url: str) -> None:
        two_reporters(client)
        run_sql(database_url, "UPDATE feedback SET status = 'posted' WHERE id = 1")

        assert dismiss(client, 1).status_code == 409
        assert client.post(f"{INBOX}/1/reopen").status_code == 409
        assert client.get(f"{INBOX}/1").json()["status"] == "posted"
