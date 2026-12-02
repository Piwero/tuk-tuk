"""Sending Feedback (ADR 0023, issue #614): an Admin lets a User send
Feedback with the "Can send Feedback" flag; Admins are always allowed."""

from collections.abc import Iterator
from datetime import timedelta

import pytest
from alembic import command
from fastapi.testclient import TestClient

from tests.conftest import (
    FakeClock,
    create_user_row,
    drop_database,
    fresh_database,
    log_in,
    run_sql,
)
from tests.test_migrations import alembic_config

FEEDBACK = "/api/v1/feedback"
USERS = "/api/v1/admin/users"
ME = "/api/v1/auth/me"
PASSWORD = "member-password"
CONTEXT = {
    "app_version": "3.8.7",
    "route": "/settings/account",
    "user_agent": "Mozilla/5.0 Test",
    "viewport": {"width": 390, "height": 844},
    "client_time": "2026-05-01T09:30:00+02:00",
}
SUBMISSION = {"kind": "bug", "description": "The timer froze.", "context": CONTEXT}


@pytest.fixture
def empty_database_url(postgres_server: str) -> Iterator[str]:
    url = fresh_database(postgres_server)
    yield url
    drop_database(url)


def member_client(client: TestClient) -> tuple[int, TestClient]:
    member = create_user_row(client, "bea", "bea@example.com", password=PASSWORD)
    member_client = TestClient(client.app)
    log_in(member_client, "bea", PASSWORD)
    return member.id, member_client


def allow(client: TestClient, user_id: int, allowed: bool = True) -> None:
    response = client.patch(f"{USERS}/{user_id}", json={"can_send_feedback": allowed})
    assert response.status_code == 200, response.text


class TestTheFlag:
    def test_is_off_by_default(self, client: TestClient) -> None:
        member_id, member = member_client(client)

        assert member.get(ME).json()["can_send_feedback"] is False
        users = {u["id"]: u for u in client.get(USERS).json()["items"]}
        assert users[member_id]["can_send_feedback"] is False

    def test_an_admin_turns_it_on_and_off(self, client: TestClient) -> None:
        member_id, member = member_client(client)

        allow(client, member_id)
        assert member.get(ME).json()["can_send_feedback"] is True

        allow(client, member_id, False)
        assert member.get(ME).json()["can_send_feedback"] is False

    def test_an_admin_always_has_it(self, client: TestClient) -> None:
        assert client.get(ME).json()["can_send_feedback"] is True

    def test_a_non_admin_cannot_change_it(self, client: TestClient) -> None:
        member_id, member = member_client(client)

        response = member.patch(f"{USERS}/{member_id}", json={"can_send_feedback": True})

        assert response.status_code == 403
        assert member.get(ME).json()["can_send_feedback"] is False

    def test_existing_users_start_without_it(self, empty_database_url: str) -> None:
        config = alembic_config(empty_database_url)
        command.upgrade(config, "0062_assist_enabled")
        run_sql(
            empty_database_url,
            "INSERT INTO users (username, email) VALUES ('ana', 'ana@example.com')",
        )

        command.upgrade(config, "head")

        assert run_sql(empty_database_url, "SELECT can_send_feedback FROM users") == [(False,)]


class TestSendingFeedback:
    def test_a_user_without_access_is_refused(self, client: TestClient) -> None:
        _, member = member_client(client)

        response = member.post(FEEDBACK, json=SUBMISSION)

        assert response.status_code == 403
        assert response.json()["error"]["code"] == "feedback_not_allowed"

    def test_a_user_with_access_sends_it_and_it_is_stored_as_new(
        self, client: TestClient, database_url: str, fake_clock: FakeClock
    ) -> None:
        member_id, member = member_client(client)
        allow(client, member_id)

        response = member.post(FEEDBACK, json=SUBMISSION)

        assert response.status_code == 201, response.text
        assert response.json()["status"] == "new"
        rows = run_sql(
            database_url,
            "SELECT user_id, kind, description, status, app_version, route, user_agent, "
            "viewport_width, viewport_height, created_at FROM feedback",
        )
        assert rows == [
            (
                member_id,
                "bug",
                "The timer froze.",
                "new",
                "3.8.7",
                "/settings/account",
                "Mozilla/5.0 Test",
                390,
                844,
                fake_clock.now,
            )
        ]

    def test_an_admin_is_always_allowed(self, client: TestClient) -> None:
        response = client.post(FEEDBACK, json=SUBMISSION | {"kind": "feature_request"})

        assert response.status_code == 201, response.text

    def test_a_user_whose_access_was_revoked_is_refused(self, client: TestClient) -> None:
        member_id, member = member_client(client)
        allow(client, member_id)
        allow(client, member_id, False)

        assert member.post(FEEDBACK, json=SUBMISSION).status_code == 403

    @pytest.mark.parametrize(
        "change",
        [{"kind": "complaint"}, {"description": "   "}, {"description": "x" * 5001}],
    )
    def test_an_invalid_submission_is_rejected(
        self, client: TestClient, change: dict[str, object]
    ) -> None:
        assert client.post(FEEDBACK, json=SUBMISSION | change).status_code == 422

    def test_the_eleventh_within_24_hours_is_rejected(
        self, client: TestClient, fake_clock: FakeClock
    ) -> None:
        for _ in range(10):
            assert client.post(FEEDBACK, json=SUBMISSION).status_code == 201
            fake_clock.advance(timedelta(hours=1))

        # The first is 10 h old, so all 10 still count.
        response = client.post(FEEDBACK, json=SUBMISSION)

        assert response.status_code == 429
        assert response.json()["error"]["code"] == "feedback_rate_limited"

    def test_the_window_rolls(self, client: TestClient, fake_clock: FakeClock) -> None:
        for _ in range(10):
            assert client.post(FEEDBACK, json=SUBMISSION).status_code == 201
        fake_clock.advance(timedelta(hours=24, seconds=1))

        assert client.post(FEEDBACK, json=SUBMISSION).status_code == 201

    def test_the_limit_is_per_user(self, client: TestClient) -> None:
        for _ in range(10):
            client.post(FEEDBACK, json=SUBMISSION)
        member_id, member = member_client(client)
        allow(client, member_id)

        assert member.post(FEEDBACK, json=SUBMISSION).status_code == 201

    def test_deleting_the_user_removes_their_feedback(
        self, client: TestClient, database_url: str
    ) -> None:
        member_id, member = member_client(client)
        allow(client, member_id)
        member.post(FEEDBACK, json=SUBMISSION)

        response = client.request(
            "DELETE", f"{USERS}/{member_id}", json={"email": "bea@example.com"}
        )

        assert response.status_code == 204, response.text
        assert run_sql(database_url, "SELECT count(*) FROM feedback") == [(0,)]
