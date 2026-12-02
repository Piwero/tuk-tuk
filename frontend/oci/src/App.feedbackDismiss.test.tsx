import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { App } from "./App";
import { FAKE_ADMIN, type FakeFeedback, fakeUser, installFakeApi } from "./test/fakeApi";

/** Dismissing and reopening Feedback in the inbox, and My Feedback (ADR 0023,
 * #616). */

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
    status: "new",
    created_at: "2026-05-01T09:30:00Z",
    context: {
      app_version: "3.8.7",
      route: "/calendar/week",
      user_agent: "Mozilla/5.0 Test",
      viewport: { width: 390, height: 844 },
      client_time: "2026-05-01T09:30:00Z",
    },
    ...overrides,
  };
}

async function openDetail(
  user: ReturnType<typeof userEvent.setup>,
  name: RegExp,
): Promise<HTMLElement> {
  await user.click(await screen.findByRole("button", { name }));
  return screen.findByRole("region", { name: "Feedback detail" });
}

describe("Dismissing Feedback", () => {
  it("dismisses with a reason, updates the status and the New badge", async () => {
    const api = installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [feedback(1, { description: "The timer froze" }), feedback(2)],
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);
    const tabs = await screen.findByRole("navigation", { name: "Settings" });
    expect(await within(tabs).findByRole("link", { name: "Feedback 2 new" })).toBeInTheDocument();

    const detail = await openDetail(user, /The timer froze/);
    await user.type(within(detail).getByLabelText("Reason (optional)"), "Duplicate of #12");
    await user.click(within(detail).getByRole("button", { name: "Dismiss" }));

    expect(await within(detail).findByText("Dismissed")).toBeInTheDocument();
    expect(within(detail).getByText(/Duplicate of #12/)).toBeInTheDocument();
    expect(within(detail).queryByRole("button", { name: "Dismiss" })).toBeNull();
    expect(await within(tabs).findByRole("link", { name: "Feedback 1 new" })).toBeInTheDocument();
    expect(
      api.requests.some(
        (r) =>
          r.method === "POST" &&
          r.url.endsWith("/api/v1/admin/feedback/1/dismiss") &&
          JSON.stringify(r.body) === JSON.stringify({ reason: "Duplicate of #12" }),
      ),
    ).toBe(true);
  });

  it("dismisses without a reason", async () => {
    installFakeApi({ users: [FAKE_ADMIN, BEA], feedback: [feedback(1)] });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    const detail = await openDetail(user, /Report number 1/);
    await user.click(within(detail).getByRole("button", { name: "Dismiss" }));

    expect(await within(detail).findByText("Dismissed")).toBeInTheDocument();
    expect(within(detail).queryByText(/Reason:/)).toBeNull();
  });

  it("reopens a dismissed item back to New and refreshes the badge", async () => {
    installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [feedback(1, { status: "dismissed", dismissal_reason: "Not a bug" })],
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);
    const tabs = await screen.findByRole("navigation", { name: "Settings" });
    expect(await within(tabs).findByRole("link", { name: "Feedback" })).toBeInTheDocument();

    const detail = await openDetail(user, /Report number 1/);
    expect(within(detail).getByText(/Not a bug/)).toBeInTheDocument();
    await user.click(within(detail).getByRole("button", { name: "Reopen" }));

    expect(await within(detail).findByText("New")).toBeInTheDocument();
    expect(within(detail).queryByText(/Not a bug/)).toBeNull();
    expect(await within(tabs).findByRole("link", { name: "Feedback 1 new" })).toBeInTheDocument();
    expect(within(detail).getByRole("button", { name: "Dismiss" })).toBeInTheDocument();
  });

  it("offers no Dismiss or Reopen on posted Feedback", async () => {
    installFakeApi({ users: [FAKE_ADMIN, BEA], feedback: [feedback(1, { status: "posted" })] });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    const detail = await openDetail(user, /Report number 1/);

    expect(within(detail).queryByRole("button", { name: "Dismiss" })).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Reopen" })).toBeNull();
  });
});

describe("My Feedback", () => {
  it("lists the User's own items with their status and the dismissal reason", async () => {
    installFakeApi({
      users: [FAKE_ADMIN, BEA],
      sessionUserId: BEA.id,
      feedback: [
        feedback(1, { description: "The timer froze" }),
        feedback(2, {
          kind: "feature_request",
          description: "Dark calendar",
          status: "dismissed",
          dismissal_reason: "Out of scope",
        }),
        feedback(3, { user_id: FAKE_ADMIN.id, description: "Admin only note" }),
      ],
    });
    window.history.replaceState(null, "", "/settings/account");
    const user = userEvent.setup();
    render(<App />);

    const tabs = await screen.findByRole("navigation", { name: "Settings" });
    await user.click(await within(tabs).findByRole("link", { name: "My feedback" }));

    const list = await screen.findByRole("region", { name: "My feedback" });
    const items = await within(list).findAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Feature Request");
    expect(items[0]).toHaveTextContent("Dark calendar");
    expect(items[0]).toHaveTextContent("Dismissed");
    expect(items[0]).toHaveTextContent("Out of scope");
    expect(items[1]).toHaveTextContent("The timer froze");
    expect(items[1]).toHaveTextContent("New");
    expect(within(list).queryByText("Admin only note")).toBeNull();
    expect(window.location.pathname).toBe("/settings/my-feedback");
  });

  it("says so when there is nothing yet", async () => {
    installFakeApi({ users: [FAKE_ADMIN, BEA], sessionUserId: BEA.id });
    window.history.replaceState(null, "", "/settings/my-feedback");
    render(<App />);

    expect(await screen.findByText("You haven't sent any feedback yet")).toBeInTheDocument();
  });

  it("is not offered to a User without access and without past Feedback", async () => {
    const cal = fakeUser("cal");
    installFakeApi({ users: [FAKE_ADMIN, cal], sessionUserId: cal.id });
    window.history.replaceState(null, "", "/settings/account");
    render(<App />);

    const tabs = await screen.findByRole("navigation", { name: "Settings" });
    await within(tabs).findByRole("link", { name: "GitHub" });
    expect(within(tabs).queryByRole("link", { name: "My feedback" })).toBeNull();
  });

  it("stays visible to a User whose access was revoked after sending", async () => {
    const revoked = fakeUser("rev", { can_send_feedback: false });
    installFakeApi({
      users: [FAKE_ADMIN, revoked],
      sessionUserId: revoked.id,
      feedback: [feedback(1, { user_id: revoked.id, description: "Old report" })],
    });
    window.history.replaceState(null, "", "/settings/my-feedback");
    render(<App />);

    expect(await screen.findByText("Old report")).toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe("/settings/my-feedback"));
  });
});
