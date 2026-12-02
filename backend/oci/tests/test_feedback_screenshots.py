"""Screenshots on Feedback (ADR 0023, issue #615): up to 3 images of 5 MB,
PNG/JPEG/WebP checked by content, visible only to the reporter and Admins."""

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.conftest import create_user_row, log_in, run_sql
from tests.test_feedback import FEEDBACK, SUBMISSION, allow, member_client

INBOX = "/api/v1/admin/feedback"
PNG = b"\x89PNG\r\n\x1a\n" + b"png-body" * 8
JPEG = b"\xff\xd8\xff\xe0" + b"jpeg-body" * 8
WEBP = b"RIFF\x24\x00\x00\x00WEBPVP8 " + b"webp-body" * 4
MAX_BYTES = 5 * 1024 * 1024


def submit(client: TestClient, *images: tuple[str, bytes, str]) -> Any:
    files = [("screenshots", image) for image in images]
    return client.post(FEEDBACK, data={"payload": json.dumps(SUBMISSION)}, files=files or None)


def count_screenshots(database_url: str) -> int:
    return int(run_sql(database_url, "SELECT count(*) FROM feedback_screenshots")[0][0])


class TestAcceptingScreenshots:
    def test_stores_three_images_of_the_allowed_types(self, client: TestClient) -> None:
        response = submit(
            client,
            ("a.png", PNG, "image/png"),
            ("b.jpg", JPEG, "image/jpeg"),
            ("c.webp", WEBP, "image/webp"),
        )

        assert response.status_code == 201, response.text
        detail = client.get(f"{INBOX}/{response.json()['id']}").json()
        assert [(s["content_type"], s["size"]) for s in detail["screenshots"]] == [
            ("image/png", len(PNG)),
            ("image/jpeg", len(JPEG)),
            ("image/webp", len(WEBP)),
        ]

    def test_text_only_multipart_still_works(self, client: TestClient) -> None:
        response = submit(client)

        assert response.status_code == 201
        assert client.get(f"{INBOX}/{response.json()['id']}").json()["screenshots"] == []

    def test_json_submissions_keep_working(self, client: TestClient) -> None:
        assert client.post(FEEDBACK, json=SUBMISSION).status_code == 201

    def test_the_type_comes_from_the_content_not_the_label(self, client: TestClient) -> None:
        response = submit(client, ("shot.jpg", PNG, "image/jpeg"))

        assert response.status_code == 201
        detail = client.get(f"{INBOX}/{response.json()['id']}").json()
        assert detail["screenshots"][0]["content_type"] == "image/png"


class TestRejectingScreenshots:
    def test_more_than_three(self, client: TestClient, database_url: str) -> None:
        response = submit(client, *[("a.png", PNG, "image/png")] * 4)

        assert response.status_code == 422
        assert response.json()["error"]["code"] == "too_many_screenshots"
        assert client.get(INBOX).json()["items"] == []
        assert count_screenshots(database_url) == 0

    def test_over_five_megabytes(self, client: TestClient) -> None:
        big = PNG + b"0" * (MAX_BYTES - len(PNG) + 1)

        response = submit(client, ("big.png", big, "image/png"))

        assert response.status_code == 413
        assert response.json()["error"]["code"] == "screenshot_too_large"
        assert client.get(INBOX).json()["items"] == []

    def test_exactly_five_megabytes_is_fine(self, client: TestClient) -> None:
        exact = PNG + b"0" * (MAX_BYTES - len(PNG))

        assert submit(client, ("ok.png", exact, "image/png")).status_code == 201

    @pytest.mark.parametrize(
        ("name", "body", "label"),
        [
            ("notes.txt", b"just text", "text/plain"),
            ("evil.png", b"<svg onload=alert(1)></svg>", "image/png"),
            ("anim.gif", b"GIF89a" + b"0" * 20, "image/gif"),
            ("empty.png", b"", "image/png"),
        ],
    )
    def test_a_disallowed_type_even_when_mislabelled(
        self, client: TestClient, database_url: str, name: str, body: bytes, label: str
    ) -> None:
        response = submit(client, (name, body, label))

        assert response.status_code == 422
        assert response.json()["error"]["code"] == "screenshot_type_not_allowed"
        assert client.get(INBOX).json()["items"] == []
        assert count_screenshots(database_url) == 0


class TestFetchingAScreenshot:
    def sent(self, reporter: TestClient) -> str:
        response = submit(reporter, ("a.png", PNG, "image/jpeg"))
        assert response.status_code == 201, response.text
        sent = response.json()
        return f"{FEEDBACK}/{sent['id']}/screenshots/{sent['screenshots'][0]['id']}"

    def test_the_owner_gets_the_bytes(self, client: TestClient) -> None:
        bea_id, bea = member_client(client)
        allow(client, bea_id)

        response = bea.get(self.sent(bea))

        assert response.status_code == 200
        assert response.content == PNG
        assert response.headers["content-type"] == "image/png"
        assert response.headers["x-content-type-options"] == "nosniff"

    def test_an_admin_gets_any_users_image(self, client: TestClient) -> None:
        bea_id, bea = member_client(client)
        allow(client, bea_id)

        response = client.get(self.sent(bea))

        assert response.status_code == 200
        assert response.content == PNG

    def test_another_user_cannot(self, client: TestClient) -> None:
        bea_id, bea = member_client(client)
        allow(client, bea_id)
        url = self.sent(bea)
        create_user_row(client, "cy", "cy@example.com", password="cy-password")
        cy = TestClient(client.app)
        log_in(cy, "cy", "cy-password")

        assert cy.get(url).status_code == 404

    def test_a_missing_one_is_404(self, client: TestClient) -> None:
        assert client.get(f"{FEEDBACK}/999/screenshots/999").status_code == 404

    def test_deleting_the_reporter_deletes_their_screenshots(
        self, client: TestClient, database_url: str
    ) -> None:
        bea_id, bea = member_client(client)
        allow(client, bea_id)
        self.sent(bea)
        assert count_screenshots(database_url) == 1

        deleted = client.request(
            "DELETE", f"/api/v1/admin/users/{bea_id}", json={"email": "bea@example.com"}
        )

        assert deleted.status_code == 204, deleted.text
        assert count_screenshots(database_url) == 0
