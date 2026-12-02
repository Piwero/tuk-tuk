"""Rewrite with AI (ADR 0023, issue #618): the clicking Admin's own
Assistant provider turns a Feedback into a structured draft."""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from tests.conftest import run_sql
from tests.test_assisted_capture import (
    StubProvider,
    _closed_port_url,
    _configure,
)
from tests.test_feedback import FEEDBACK, SUBMISSION, allow, member_client

INBOX = "/api/v1/admin/feedback"
REWRITE = f"{INBOX}/1/rewrite"
REWRITTEN = {"title": "Timer freezes on resume", "body": "## Summary\nThe timer freezes."}
ORIGINAL = "Ana (ana@example.com) says the timer froze."


@pytest.fixture
def stub_provider() -> Iterator[StubProvider]:
    stub = StubProvider()
    stub.set_response(REWRITTEN)
    yield stub
    stub.stop()


def send(client: TestClient) -> None:
    assert client.post(FEEDBACK, json=SUBMISSION | {"description": ORIGINAL}).status_code == 201


class TestRewriteWithAI:
    def test_replaces_the_draft_and_leaves_the_original(
        self, client: TestClient, stub_provider: StubProvider
    ) -> None:
        send(client)
        _configure(client, stub_provider.base_url, enabled=False)

        response = client.post(REWRITE)

        assert response.status_code == 200, response.text
        assert response.json() == {**REWRITTEN, "kind": "bug", "edited": True}
        assert client.get(f"{INBOX}/1/draft").json() == {**REWRITTEN, "kind": "bug", "edited": True}
        detail = client.get(f"{INBOX}/1").json()
        assert detail["description"] == ORIGINAL
        assert detail["kind"] == "bug"

    def test_keeps_the_kind_the_admin_chose(
        self, client: TestClient, stub_provider: StubProvider
    ) -> None:
        send(client)
        _configure(client, stub_provider.base_url)
        client.put(f"{INBOX}/1/draft", json={"title": "T", "body": "B", "kind": "feature_request"})

        assert client.post(REWRITE).json()["kind"] == "feature_request"

    def test_can_be_rerun_and_reset(self, client: TestClient, stub_provider: StubProvider) -> None:
        send(client)
        _configure(client, stub_provider.base_url)
        client.post(REWRITE)
        stub_provider.set_response({"title": "Second", "body": "Again"})

        assert client.post(REWRITE).json()["title"] == "Second"
        reset = client.delete(f"{INBOX}/1/draft").json()
        assert reset["edited"] is False
        assert reset["body"] == ORIGINAL

    def test_sends_text_only_and_asks_to_remove_personal_data(
        self, client: TestClient, stub_provider: StubProvider
    ) -> None:
        send(client)
        _configure(client, stub_provider.base_url)

        client.post(REWRITE)

        [sent] = stub_provider.requests
        body = sent["body"]
        assert all(isinstance(m["content"], str) for m in body["messages"])
        system, user = body["messages"][0]["content"], body["messages"][-1]["content"]
        assert "personal data" in system
        assert "steps to reproduce" in system.lower()
        assert "acceptance criteria" in system.lower()
        assert "bug" in user.lower()
        assert "the timer froze" in user
        assert "/settings/account" in user
        assert "image" not in str(body).lower()
        schema = body["response_format"]["json_schema"]
        assert schema["strict"] is True
        assert set(schema["schema"]["required"]) == {"title", "body"}

    def test_is_unavailable_without_an_assistant_provider(self, client: TestClient) -> None:
        send(client)

        response = client.post(REWRITE)

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "assistant_not_configured"
        assert client.get(f"{INBOX}/1/draft").json()["edited"] is False

    def test_is_unavailable_to_an_admin_whose_own_provider_is_not_configured(
        self, client: TestClient, stub_provider: StubProvider
    ) -> None:
        send(client)
        _configure(client, stub_provider.base_url)
        other_id, other = member_client(client)
        allow(client, other_id)
        client.patch(f"/api/v1/admin/users/{other_id}", json={"is_admin": True})

        response = other.post(REWRITE)

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "assistant_not_configured"
        assert stub_provider.requests == []

    @pytest.mark.parametrize("failure", ["unreachable", "failing", "malformed", "blank_title"])
    def test_surfaces_provider_errors_and_keeps_the_draft(
        self, client: TestClient, stub_provider: StubProvider, failure: str
    ) -> None:
        send(client)
        _configure(client, stub_provider.base_url)
        if failure == "unreachable":
            _configure(client, _closed_port_url())
        elif failure == "failing":
            stub_provider.set_failing()
        elif failure == "malformed":
            stub_provider.set_response("not an object")
        else:
            stub_provider.set_response({"title": "  ", "body": "x"})

        response = client.post(REWRITE)

        assert response.status_code == 502
        assert response.json()["error"]["code"] == "assistant_failed"
        assert client.get(f"{INBOX}/1/draft").json()["edited"] is False

    def test_is_refused_for_posted_feedback(
        self, client: TestClient, stub_provider: StubProvider, database_url: str
    ) -> None:
        send(client)
        _configure(client, stub_provider.base_url)
        run_sql(database_url, "UPDATE feedback SET status = 'posted'")

        response = client.post(REWRITE)

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "feedback_locked"
        assert stub_provider.requests == []

    def test_is_refused_for_non_admins_and_unknown_feedback(
        self, client: TestClient, stub_provider: StubProvider
    ) -> None:
        send(client)
        _configure(client, stub_provider.base_url)
        bea_id, bea = member_client(client)
        allow(client, bea_id)

        assert bea.post(REWRITE).json()["error"]["code"] == "admin_required"
        assert client.post(f"{INBOX}/99/rewrite").status_code == 404
