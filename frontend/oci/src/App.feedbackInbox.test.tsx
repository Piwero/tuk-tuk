import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { App } from "./App";
import { FAKE_ADMIN, type FakeFeedback, fakeUser, installFakeApi } from "./test/fakeApi";

/** The Admin Feedback inbox (ADR 0023, #620): a read-only Settings › Feedback
 * tab for Admins, listing every User's Feedback, with a badge for the New. */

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

const SEED = [
  feedback(1, { kind: "bug", description: "The timer froze" }),
  feedback(2, { kind: "feature_request", description: "Dark calendar", status: "dismissed" }),
  feedback(3, { user_id: FAKE_ADMIN.id, description: "Admin note" }),
];

async function openAccountMenu(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(await screen.findByRole("button", { name: "Account menu" }));
  return screen.getByRole("menu", { name: "Account menu" });
}

describe("Feedback tab", () => {
  it("is in Settings for an Admin, and not for anyone else", async () => {
    installFakeApi({ users: [FAKE_ADMIN, BEA], feedback: SEED });
    window.history.replaceState(null, "", "/settings/account");
    const { unmount } = render(<App />);
    const tabs = await screen.findByRole("navigation", { name: "Settings" });
    expect(await within(tabs).findByRole("link", { name: /Feedback/ })).toBeInTheDocument();
    unmount();

    installFakeApi({ users: [BEA] });
    window.history.replaceState(null, "", "/settings/account");
    render(<App />);
    const memberTabs = await screen.findByRole("navigation", { name: "Settings" });
    await within(memberTabs).findByRole("link", { name: "GitHub" });
    expect(within(memberTabs).queryByRole("link", { name: /Feedback/ })).toBeNull();
  });

  it("redirects a non-Admin away from its URL", async () => {
    installFakeApi({ users: [BEA] });
    window.history.replaceState(null, "", "/settings/feedback");
    render(<App />);

    await waitFor(() => expect(window.location.pathname).toBe("/settings/account"));
  });

  it("shows the New count as a badge on the tab and on the Admin's menu", async () => {
    installFakeApi({ users: [FAKE_ADMIN, BEA], feedback: SEED });
    window.history.replaceState(null, "", "/settings/account");
    const user = userEvent.setup();
    render(<App />);

    const tabs = await screen.findByRole("navigation", { name: "Settings" });
    expect(await within(tabs).findByRole("link", { name: "Feedback 2 new" })).toBeInTheDocument();
    const menu = await openAccountMenu(user);
    expect(within(menu).getByRole("menuitem", { name: "Feedback 2 new" })).toBeInTheDocument();
  });

  it("shows no badge when nothing is New", async () => {
    installFakeApi({ users: [FAKE_ADMIN, BEA], feedback: SEED.slice(1, 2) });
    window.history.replaceState(null, "", "/settings/account");
    render(<App />);

    const tabs = await screen.findByRole("navigation", { name: "Settings" });
    expect(await within(tabs).findByRole("link", { name: "Feedback" })).toBeInTheDocument();
  });
});

describe("Feedback inbox", () => {
  it("lists every User's Feedback with kind, reporter, date, preview and status", async () => {
    installFakeApi({ users: [FAKE_ADMIN, BEA], feedback: SEED });
    window.history.replaceState(null, "", "/settings/feedback");
    render(<App />);

    const rows = await screen.findAllByRole("row");
    const cells = rows.slice(1).map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    );
    expect(cells).toEqual([
      ["Bug", "admin", expect.stringContaining("2026"), "Admin note", "New"],
      ["Feature Request", "bea", expect.stringContaining("2026"), "Dark calendar", "Dismissed"],
      ["Bug", "bea", expect.stringContaining("2026"), "The timer froze", "New"],
    ]);
  });

  it("opens an item to read its description and captured context", async () => {
    installFakeApi({ users: [FAKE_ADMIN, BEA], feedback: SEED });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: /The timer froze/ }));

    const detail = await screen.findByRole("region", { name: "Feedback detail" });
    expect(within(detail).getByText("The timer froze", { selector: "p" })).toBeInTheDocument();
    expect(within(detail).getByText("bea")).toBeInTheDocument();
    expect(within(detail).getByText("3.8.7")).toBeInTheDocument();
    expect(within(detail).getByText("/calendar/week")).toBeInTheDocument();
    expect(within(detail).getByText("Mozilla/5.0 Test")).toBeInTheDocument();
    expect(within(detail).getByText("390 × 844")).toBeInTheDocument();

    await user.click(within(detail).getByRole("button", { name: "Back to inbox" }));
    expect(await screen.findAllByRole("row")).toHaveLength(4);
  });

  it("says so when the inbox is empty", async () => {
    installFakeApi({ users: [FAKE_ADMIN] });
    window.history.replaceState(null, "", "/settings/feedback");
    render(<App />);

    expect(await screen.findByText("No feedback yet")).toBeInTheDocument();
  });
});

/** The Admin's draft of the future GitHub issue (#621): title, body and kind,
 * saved apart from the original. No AI and no posting here. */
describe("Feedback draft", () => {
  async function openDraftOf(
    user: ReturnType<typeof userEvent.setup>,
    preview: RegExp,
  ): Promise<HTMLElement> {
    await user.click(await screen.findByRole("button", { name: preview }));
    return await screen.findByRole("region", { name: "Draft" });
  }

  it("starts from the original: title is the first line, body the description", async () => {
    installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [feedback(1, { description: "Timer froze\nafter resume" })],
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    const draft = await openDraftOf(user, /Timer froze/);

    expect(await within(draft).findByRole("textbox", { name: "Title" })).toHaveValue("Timer froze");
    expect(within(draft).getByRole("textbox", { name: "Body" })).toHaveValue(
      "Timer froze\nafter resume",
    );
    expect(within(draft).getByRole("combobox", { name: "Kind" })).toHaveValue("bug");
    expect(within(draft).getByRole("button", { name: "Reset to original" })).toBeDisabled();
  });

  it("saves edits, keeps them after a reload and leaves the original alone", async () => {
    const api = installFakeApi({ users: [FAKE_ADMIN, BEA], feedback: [feedback(1)] });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    const { unmount } = render(<App />);

    const draft = await openDraftOf(user, /Report number 1/);
    const title = await within(draft).findByRole("textbox", { name: "Title" });
    await user.clear(title);
    await user.type(title, "Timer freezes");
    await user.selectOptions(
      within(draft).getByRole("combobox", { name: "Kind" }),
      "feature_request",
    );
    await user.click(within(draft).getByRole("button", { name: "Save draft" }));

    expect(await within(draft).findByText("Draft saved")).toBeInTheDocument();
    expect(api.feedback[0]?.description).toBe("Report number 1");
    expect(api.feedback[0]?.kind).toBe("bug");

    unmount();
    render(<App />);
    const reloaded = await openDraftOf(user, /Report number 1/);
    expect(await within(reloaded).findByRole("textbox", { name: "Title" })).toHaveValue(
      "Timer freezes",
    );
    expect(within(reloaded).getByRole("combobox", { name: "Kind" })).toHaveValue("feature_request");
    const detail = await screen.findByRole("region", { name: "Feedback detail" });
    expect(within(detail).getByText("Report number 1", { selector: "p" })).toBeInTheDocument();
  });

  it("resets the draft back to the original", async () => {
    installFakeApi({ users: [FAKE_ADMIN, BEA], feedback: [feedback(1)] });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    const draft = await openDraftOf(user, /Report number 1/);
    const body = await within(draft).findByRole("textbox", { name: "Body" });
    await user.clear(body);
    await user.type(body, "Rewritten by hand");
    await user.click(within(draft).getByRole("button", { name: "Save draft" }));
    await within(draft).findByText("Draft saved");

    await user.click(within(draft).getByRole("button", { name: "Reset to original" }));

    await waitFor(() =>
      expect(within(draft).getByRole("textbox", { name: "Body" })).toHaveValue("Report number 1"),
    );
    expect(within(draft).getByRole("textbox", { name: "Title" })).toHaveValue("Report number 1");
    expect(within(draft).getByRole("button", { name: "Reset to original" })).toBeDisabled();
  });

  it("will not save a blank title", async () => {
    installFakeApi({ users: [FAKE_ADMIN, BEA], feedback: [feedback(1)] });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    const draft = await openDraftOf(user, /Report number 1/);
    await user.clear(await within(draft).findByRole("textbox", { name: "Title" }));

    expect(within(draft).getByRole("button", { name: "Save draft" })).toBeDisabled();
  });

  it("locks a posted Feedback's draft", async () => {
    installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [feedback(1, { status: "posted" })],
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    const draft = await openDraftOf(user, /Report number 1/);

    expect(await within(draft).findByRole("textbox", { name: "Title" })).toBeDisabled();
    expect(within(draft).queryByRole("button", { name: "Save draft" })).toBeNull();
    expect(within(draft).queryByRole("button", { name: "Reset to original" })).toBeNull();
  });
});
