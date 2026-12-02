"""The Assist on/off switch and availability probe (ADR 0005, as amended).

Assist has no provider of its own: it rides on the Assistant's configured
provider and model (ADR 0009), and the only thing it stores is whether the
user has turned it on. It is off until they do.

Assist is invisible when absent: the status endpoint is how the frontend
asks, on load and on every window refocus, whether it's safe to render any
AI affordance. It must never error — Assist switched off, the Assistant
unconfigured, or its provider unreachable all collapse to the same
`available: false`.
"""

import socket
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from tests.conftest import FakeClock, log_in_admin

_API_KEY = "test-api-key"


class _ModelsHandler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        if self.path != "/models" or self.headers.get("Authorization") != f"Bearer {_API_KEY}":
            self.send_response(404)
            self.end_headers()
            return
        body = b'{"data": []}'
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        pass


class StubProvider:
    """A real HTTP server standing in for the Assistant's OpenAI-compatible
    provider's `GET /models`, so the probe exercises the real outbound
    httpx call rather than a mocked transport."""

    def __init__(self) -> None:
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), _ModelsHandler)
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    @property
    def base_url(self) -> str:
        host, port = self._server.server_address[:2]
        return f"http://{host}:{port}"

    def stop(self) -> None:
        self._server.shutdown()
        self._thread.join()


@pytest.fixture
def stub_provider() -> Iterator[StubProvider]:
    stub = StubProvider()
    yield stub
    stub.stop()


def _closed_port_url() -> str:
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    return f"http://127.0.0.1:{port}"


@contextmanager
def make_client(database_url: str, fake_clock: FakeClock) -> Iterator[TestClient]:
    app = create_app(Settings(database_url=database_url), clock=fake_clock)
    with TestClient(app) as test_client:
        log_in_admin(test_client)
        yield test_client


def _configure_assistant(client: TestClient, base_url: str) -> None:
    response = client.put(
        "/api/v1/assistant/config",
        json={"base_url": base_url, "model": "gpt-4o-mini", "api_key": _API_KEY},
    )
    assert response.status_code == 200, response.text


def _set_enabled(client: TestClient, enabled: bool) -> None:
    response = client.put("/api/v1/assist/config", json={"enabled": enabled})
    assert response.status_code == 200, response.text


class TestAssistStatus:
    def test_unavailable_when_nothing_is_set_up(
        self, database_url: str, fake_clock: FakeClock
    ) -> None:
        with make_client(database_url, fake_clock) as client:
            response = client.get("/api/v1/assist/status")

        assert response.status_code == 200
        assert response.json() == {"available": False}

    def test_unavailable_while_switched_off_even_with_a_reachable_assistant(
        self, database_url: str, fake_clock: FakeClock, stub_provider: StubProvider
    ) -> None:
        with make_client(database_url, fake_clock) as client:
            _configure_assistant(client, stub_provider.base_url)
            response = client.get("/api/v1/assist/status")

        assert response.json() == {"available": False}

    def test_unavailable_when_switched_on_without_an_assistant_provider(
        self, database_url: str, fake_clock: FakeClock
    ) -> None:
        with make_client(database_url, fake_clock) as client:
            _set_enabled(client, True)
            response = client.get("/api/v1/assist/status")

        assert response.json() == {"available": False}

    def test_unavailable_when_the_assistant_provider_is_unreachable(
        self, database_url: str, fake_clock: FakeClock
    ) -> None:
        with make_client(database_url, fake_clock) as client:
            _configure_assistant(client, _closed_port_url())
            _set_enabled(client, True)
            response = client.get("/api/v1/assist/status")

        assert response.json() == {"available": False}

    def test_available_when_switched_on_and_the_assistant_provider_is_reachable(
        self, database_url: str, fake_clock: FakeClock, stub_provider: StubProvider
    ) -> None:
        with make_client(database_url, fake_clock) as client:
            _configure_assistant(client, stub_provider.base_url)
            _set_enabled(client, True)
            response = client.get("/api/v1/assist/status")

        assert response.json() == {"available": True}

    def test_hiding_the_assistant_section_does_not_switch_assist_off(
        self, database_url: str, fake_clock: FakeClock, stub_provider: StubProvider
    ) -> None:
        with make_client(database_url, fake_clock) as client:
            _configure_assistant(client, stub_provider.base_url)
            _set_enabled(client, True)
            sections = client.get("/api/v1/settings/sections").json()
            client.put("/api/v1/settings/sections", json={**sections, "assistant": False})
            response = client.get("/api/v1/assist/status")

        assert response.json() == {"available": True}


class TestAssistConfig:
    def test_is_off_by_default(self, database_url: str, fake_clock: FakeClock) -> None:
        with make_client(database_url, fake_clock) as client:
            response = client.get("/api/v1/assist/config")

        assert response.status_code == 200
        assert response.json() == {"enabled": False}

    def test_switching_on_and_off_is_saved(self, database_url: str, fake_clock: FakeClock) -> None:
        with make_client(database_url, fake_clock) as client:
            on = client.put("/api/v1/assist/config", json={"enabled": True})
            read_on = client.get("/api/v1/assist/config")
            off = client.put("/api/v1/assist/config", json={"enabled": False})
            read_off = client.get("/api/v1/assist/config")

        assert on.json() == read_on.json() == {"enabled": True}
        assert off.json() == read_off.json() == {"enabled": False}

    def test_enabled_is_required(self, database_url: str, fake_clock: FakeClock) -> None:
        with make_client(database_url, fake_clock) as client:
            response = client.put("/api/v1/assist/config", json={})

        assert response.status_code == 422

    def test_switching_assist_never_touches_the_assistants_configuration(
        self, database_url: str, fake_clock: FakeClock, stub_provider: StubProvider
    ) -> None:
        with make_client(database_url, fake_clock) as client:
            _configure_assistant(client, stub_provider.base_url)
            before = client.get("/api/v1/assistant/config").json()
            _set_enabled(client, True)
            _set_enabled(client, False)
            after = client.get("/api/v1/assistant/config").json()

        assert after == before

    def test_there_is_no_separate_provider_or_model_to_configure(
        self, database_url: str, fake_clock: FakeClock
    ) -> None:
        with make_client(database_url, fake_clock) as client:
            models = client.get("/api/v1/assist/models")
            remove = client.delete("/api/v1/assist/config")

        assert models.status_code in (404, 405)
        assert remove.status_code == 405
