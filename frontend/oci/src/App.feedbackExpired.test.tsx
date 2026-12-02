import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { App } from "./App";
import { FAKE_ADMIN, type FakeFeedback, fakeUser, installFakeApi } from "./test/fakeApi";

/** Screenshots purged 90 days after Posted or Dismissed (ADR 0023, #619). */

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

const BEA = fakeUser("bea", { can_send_feedback: true });

function feedback(id: number, overrides: Partial<FakeFeedback> = {}): FakeFeedback {
  return {
    id,
    user_id: BEA.id,
    kind: "bug",
    description: `Report number ${id}`,
    status: "dismissed",
    created_at: "2026-01-01T09:30:00Z",
    resolved_at: "2026-01-02T09:30:00Z",
    context: {
      app_version: "3.8.7",
      route: "/calendar/week",
      user_agent: "Mozilla/5.0 Test",
      viewport: { width: 390, height: 844 },
      client_time: "2026-01-01T09:30:00Z",
    },
    screenshots: [{ id: 7, content_type: "image/png", size: 1200, expired: true }],
    ...overrides,
  };
}

describe("Expired screenshots", () => {
  it("the inbox detail says screenshots expired instead of showing images", async () => {
    installFakeApi({ users: [FAKE_ADMIN, BEA], feedback: [feedback(1)] });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: /Report number 1/ }));
    const detail = await screen.findByRole("region", { name: "Feedback detail" });

    expect(within(detail).getByText("Screenshots expired")).toBeInTheDocument();
    expect(within(detail).queryByRole("img")).not.toBeInTheDocument();
  });

  it("My feedback says screenshots expired", async () => {
    installFakeApi({ users: [FAKE_ADMIN, BEA], feedback: [feedback(1)], sessionUserId: BEA.id });
    window.history.replaceState(null, "", "/settings/my-feedback");
    render(<App />);

    const mine = await screen.findByRole("region", { name: "My feedback" });

    expect(await within(mine).findByText("Screenshots expired")).toBeInTheDocument();
  });

  it("shows no expired note while the images are still kept", async () => {
    installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [feedback(1, { screenshots: [{ id: 7, content_type: "image/png", size: 1200 }] })],
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: /Report number 1/ }));
    const detail = await screen.findByRole("region", { name: "Feedback detail" });

    expect(within(detail).queryByText("Screenshots expired")).not.toBeInTheDocument();
    expect(within(detail).getByRole("img", { name: "Screenshot 1" })).toBeInTheDocument();
  });
});
