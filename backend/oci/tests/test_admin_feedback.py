"""The Admin Feedback inbox (ADR 0023, issue #620): every Admin reads every
User's Feedback; nobody else gets in."""

import pytest
from fastapi.testclient import TestClient

from tests.conftest import log_in, run_sql
from tests.test_feedback import FEEDBACK, PASSWORD, SUBMISSION, USERS, allow, member_client

INBOX = "/api/v1/admin/feedback"
INBOX_ENDPOINTS = [
    ("GET", INBOX),
    ("GET", f"{INBOX}/1"),
    ("GET", f"{INBOX}/count"),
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
