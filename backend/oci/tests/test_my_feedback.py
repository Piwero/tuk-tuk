"""My Feedback (ADR 0023, issue #616): a User follows the status of their
own Feedback, read-only, even after their access was revoked."""

from fastapi.testclient import TestClient

from tests.test_admin_feedback import INBOX, dismiss
from tests.test_feedback import FEEDBACK, SUBMISSION, allow, member_client


def send(client: TestClient, description: str, kind: str = "bug") -> int:
    response = client.post(FEEDBACK, json=SUBMISSION | {"kind": kind, "description": description})
    assert response.status_code == 201, response.text
    return int(response.json()["id"])


class TestMyFeedback:
    def test_lists_only_the_callers_own_newest_first(self, client: TestClient) -> None:
        bea_id, bea = member_client(client)
        allow(client, bea_id)
        send(client, "Admin's report")
        first = send(bea, "Bea's first")
        second = send(bea, "Bea's second", "feature_request")

        items = bea.get(FEEDBACK).json()["items"]

        assert [(i["id"], i["kind"], i["status"], i["description"]) for i in items] == [
            (second, "feature_request", "new", "Bea's second"),
            (first, "bug", "new", "Bea's first"),
        ]
        assert all("reporter" not in i for i in items)

    def test_an_admin_sees_only_their_own_here(self, client: TestClient) -> None:
        bea_id, bea = member_client(client)
        allow(client, bea_id)
        send(bea, "Bea's report")
        mine = send(client, "Admin's report")

        assert [i["id"] for i in client.get(FEEDBACK).json()["items"]] == [mine]

    def test_shows_the_dismissal_and_its_reason(self, client: TestClient) -> None:
        bea_id, bea = member_client(client)
        allow(client, bea_id)
        reported = send(bea, "Bea's report")
        dismiss(client, reported, "Fixed in the next release")

        [item] = bea.get(FEEDBACK).json()["items"]

        assert (item["status"], item["dismissal_reason"]) == (
            "dismissed",
            "Fixed in the next release",
        )
        assert item["resolved_at"] is not None

    def test_a_reopened_item_is_new_again_without_a_reason(self, client: TestClient) -> None:
        bea_id, bea = member_client(client)
        allow(client, bea_id)
        reported = send(bea, "Bea's report")
        dismiss(client, reported, "Not a bug")
        client.post(f"{INBOX}/{reported}/reopen")

        [item] = bea.get(FEEDBACK).json()["items"]

        assert (item["status"], item["dismissal_reason"]) == ("new", None)

    def test_a_user_without_feedback_gets_an_empty_list(self, client: TestClient) -> None:
        _, bea = member_client(client)

        assert bea.get(FEEDBACK).json() == {"items": []}

    def test_a_revoked_user_still_lists_past_feedback_but_cannot_send(
        self, client: TestClient
    ) -> None:
        bea_id, bea = member_client(client)
        allow(client, bea_id)
        send(bea, "Bea's report")
        allow(client, bea_id, False)

        assert len(bea.get(FEEDBACK).json()["items"]) == 1
        assert bea.post(FEEDBACK, json=SUBMISSION).status_code == 403
        assert len(client.get(INBOX).json()["items"]) == 1

    def test_requires_signing_in(self, unauthenticated_client: TestClient) -> None:
        assert unauthenticated_client.get(FEEDBACK).status_code == 401

    def test_cannot_be_edited_or_deleted_by_the_user(self, client: TestClient) -> None:
        bea_id, bea = member_client(client)
        allow(client, bea_id)
        reported = send(bea, "Bea's report")

        assert bea.patch(f"{FEEDBACK}/{reported}", json={"description": "x"}).status_code in (
            404,
            405,
        )
        assert bea.delete(f"{FEEDBACK}/{reported}").status_code in (404, 405)
