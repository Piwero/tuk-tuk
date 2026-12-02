"""Posting Feedback to GitHub (ADR 0023, issue #617): an Admin files the
current draft as an issue with their own GitHub Token."""

from fastapi.testclient import TestClient
from httpx import Response

from app.github_source import (
    GitHubTokenPermissionError,
    TerminalGitHubSourceError,
    TransientGitHubSourceError,
)
from tests.conftest import FakeGitHubSource
from tests.test_admin_feedback import INBOX, dismiss
from tests.test_feedback import FEEDBACK, SUBMISSION, allow, member_client

REPO = "piwero/tuk-tuk"
TOKEN = "github_pat_11POSTING0token"
TOKENS = "/api/v1/github/tokens"
POSTING = f"{INBOX}/posting"


def target(client: TestClient, repo: str | None = REPO) -> None:
    client.app.state.settings.feedback_github_repo = repo  # type: ignore[attr-defined]


def configure(client: TestClient, source: FakeGitHubSource, repo: str | None = REPO) -> None:
    """Names the target repository and gives the signed-in Admin a token
    for its owner."""
    target(client, repo)
    source.register_token(TOKEN, owner_login="piwero")
    source.register_repositories(TOKEN, [(1, REPO)])
    assert client.post(TOKENS, json={"token": TOKEN}).status_code == 201


def post(client: TestClient, feedback_id: int = 1) -> Response:
    return client.post(f"{INBOX}/{feedback_id}/post")


class TestThePostedIssue:
    def test_files_the_draft_with_labels_context_and_footer(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        configure(client, fake_github_source)
        client.post(FEEDBACK, json=SUBMISSION)
        client.put(
            f"{INBOX}/1/draft",
            json={"title": "Timer freezes", "body": "## Summary\nIt froze.", "kind": "bug"},
        )

        response = post(client)

        assert response.status_code == 200, response.text
        [call] = fake_github_source.create_issue_calls
        assert call["token"] == TOKEN
        assert call["repository"] == REPO
        assert call["title"] == "Timer freezes"
        assert call["labels"] == ["bug", "needs-triage", "from-app"]
        body = call["body"]
        assert body.startswith("## Summary\nIt froze.")
        assert "<details>" in body
        context = body[body.index("<details>") : body.index("</details>")]
        for fact in ("3.8.7", "/settings/account", "Mozilla/5.0 Test", "390"):
            assert fact in context
        assert body.rstrip().endswith("Filed from tuk-tuk Feedback")

    def test_a_feature_request_is_labelled_enhancement(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        configure(client, fake_github_source)
        client.post(FEEDBACK, json=SUBMISSION | {"kind": "feature_request"})

        post(client)

        assert fake_github_source.create_issue_calls[0]["labels"][0] == "enhancement"

    def test_names_nothing_about_the_reporter(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        configure(client, fake_github_source)
        bea_id, bea = member_client(client)
        allow(client, bea_id)
        bea.post(FEEDBACK, json=SUBMISSION)

        post(client)

        call = fake_github_source.create_issue_calls[0]
        text = (call["title"] + call["body"]).lower()
        assert "bea" not in text
        assert "example.com" not in text


class TestAfterPosting:
    def test_becomes_posted_with_the_issue_number_and_url(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        configure(client, fake_github_source)
        client.post(FEEDBACK, json=SUBMISSION)

        detail = post(client).json()

        assert detail["status"] == "posted"
        assert detail["issue_number"] == 1
        assert detail["issue_url"] == f"https://github.com/{REPO}/issues/1"
        assert detail["resolved_at"] is not None
        item = client.get(INBOX).json()["items"][0]
        assert item["issue_number"] == 1
        assert item["issue_url"] == detail["issue_url"]
        assert client.get(f"{INBOX}/count").json() == {"new": 0}

    def test_the_reporter_sees_the_link_in_my_feedback(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        configure(client, fake_github_source)
        bea_id, bea = member_client(client)
        allow(client, bea_id)
        bea.post(FEEDBACK, json=SUBMISSION)
        post(client)

        [mine] = bea.get(FEEDBACK).json()["items"]

        assert mine["status"] == "posted"
        assert mine["issue_number"] == 1
        assert mine["issue_url"] == f"https://github.com/{REPO}/issues/1"

    def test_unposted_items_have_no_issue(self, client: TestClient) -> None:
        client.post(FEEDBACK, json=SUBMISSION)

        [mine] = client.get(FEEDBACK).json()["items"]

        assert mine["issue_number"] is None
        assert mine["issue_url"] is None

    def test_a_second_post_is_rejected_as_locked(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        configure(client, fake_github_source)
        client.post(FEEDBACK, json=SUBMISSION)
        post(client)

        again = post(client)

        assert again.status_code == 409
        assert again.json()["error"]["code"] == "feedback_locked"
        assert len(fake_github_source.create_issue_calls) == 1

    def test_a_posted_item_keeps_its_draft_locked(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        configure(client, fake_github_source)
        client.post(FEEDBACK, json=SUBMISSION)
        post(client)

        reply = client.delete(f"{INBOX}/1/draft")

        assert reply.status_code == 409

    def test_a_dismissed_item_cannot_be_posted(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        configure(client, fake_github_source)
        client.post(FEEDBACK, json=SUBMISSION)
        dismiss(client, 1)

        response = post(client)

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "feedback_not_new"
        assert fake_github_source.create_issue_calls == []

    def test_an_unknown_id_is_404(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        configure(client, fake_github_source)

        assert post(client, 999).status_code == 404


class TestWhenPostingIsUnavailable:
    def test_without_a_target_repository(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        configure(client, fake_github_source, repo=None)
        client.post(FEEDBACK, json=SUBMISSION)

        response = post(client)

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "feedback_posting_unavailable"
        assert fake_github_source.create_issue_calls == []
        assert client.get(POSTING).json() == {"repository": None, "has_token": False}

    def test_without_the_admins_token_for_that_owner(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        target(client)
        client.post(FEEDBACK, json=SUBMISSION)

        response = post(client)

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "feedback_github_token_missing"
        assert client.get(POSTING).json() == {"repository": REPO, "has_token": False}
        assert fake_github_source.create_issue_calls == []

    def test_reports_a_usable_token(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        configure(client, fake_github_source)

        assert client.get(POSTING).json() == {"repository": REPO, "has_token": True}

    def test_another_admins_token_does_not_count(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        configure(client, fake_github_source)
        client.post(FEEDBACK, json=SUBMISSION)
        bea_id, bea = member_client(client)
        client.patch(f"/api/v1/admin/users/{bea_id}", json={"is_admin": True})

        assert bea.get(POSTING).json() == {"repository": REPO, "has_token": False}
        assert bea.post(f"{INBOX}/1/post").status_code == 409
        assert fake_github_source.create_issue_calls == []

    def test_non_admins_are_refused(self, client: TestClient) -> None:
        bea_id, bea = member_client(client)
        allow(client, bea_id)
        bea.post(FEEDBACK, json=SUBMISSION)

        for response in (bea.get(POSTING), bea.post(f"{INBOX}/1/post")):
            assert response.status_code == 403
            assert response.json()["error"]["code"] == "admin_required"


class TestGitHubFailures:
    def test_a_missing_permission_names_the_scope_to_grant(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        configure(client, fake_github_source)
        fake_github_source.register_create_issue_error(
            TOKEN, GitHubTokenPermissionError("GitHub returned 403")
        )
        client.post(FEEDBACK, json=SUBMISSION)

        response = post(client)

        assert response.status_code == 403
        error = response.json()["error"]
        assert error["code"] == "github_token_lacks_issues_write"
        assert error["message"] == f"Your GitHub Token lacks Issues: write on {REPO}"
        assert client.get(f"{INBOX}/1").json()["status"] == "new"

    def test_a_github_outage_is_retryable_and_leaves_it_new(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        configure(client, fake_github_source)
        fake_github_source.register_create_issue_error(TOKEN, TransientGitHubSourceError("boom"))
        client.post(FEEDBACK, json=SUBMISSION)

        response = post(client)

        assert response.status_code == 502
        assert response.json()["error"]["code"] == "github_unavailable"
        assert client.get(f"{INBOX}/1").json()["status"] == "new"

    def test_a_rejected_token_asks_to_reconnect(
        self, client: TestClient, fake_github_source: FakeGitHubSource
    ) -> None:
        configure(client, fake_github_source)
        fake_github_source.register_create_issue_error(TOKEN, TerminalGitHubSourceError("401"))
        client.post(FEEDBACK, json=SUBMISSION)

        response = post(client)

        assert response.status_code == 409
        assert response.json()["error"]["code"] == "github_token_rejected"
        assert client.get(f"{INBOX}/1").json()["status"] == "new"
