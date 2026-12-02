import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { App } from "./App";
import { type FakeFeedback, fakeUser, installFakeApi } from "./test/fakeApi";

/** Sending Feedback (ADR 0023, #614): the entry point follows the "Can send
 * Feedback" flag, the form captures its context itself, and Admins turn the
 * flag on from Settings › Users. */

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

const MEMBER_WITH_ACCESS = fakeUser("bea", { can_send_feedback: true });
const MEMBER_WITHOUT_ACCESS = fakeUser("cy");

async function openAccountMenu(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(await screen.findByRole("button", { name: "Account menu" }));
  return screen.getByRole("menu", { name: "Account menu" });
}

function recentFeedback(userId: number, count: number): FakeFeedback[] {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    user_id: userId,
    kind: "bug" as const,
    description: "Earlier",
    status: "new" as const,
    created_at: new Date().toISOString(),
    context: {
      app_version: "dev",
      route: "/",
      user_agent: "ua",
      viewport: { width: 1, height: 1 },
      client_time: new Date().toISOString(),
    },
  }));
}

describe("Send feedback entry point", () => {
  it("is in the user menu for a User with access", async () => {
    installFakeApi({ users: [MEMBER_WITH_ACCESS] });
    const user = userEvent.setup();
    render(<App />);

    const menu = await openAccountMenu(user);

    expect(within(menu).getByRole("menuitem", { name: "Send feedback" })).toBeInTheDocument();
  });

  it("is absent for a User without access", async () => {
    installFakeApi({ users: [MEMBER_WITHOUT_ACCESS] });
    const user = userEvent.setup();
    render(<App />);

    const menu = await openAccountMenu(user);

    expect(within(menu).queryByRole("menuitem", { name: "Send feedback" })).toBeNull();
  });

  it("is always there for an Admin", async () => {
    installFakeApi();
    const user = userEvent.setup();
    render(<App />);

    const menu = await openAccountMenu(user);

    expect(within(menu).getByRole("menuitem", { name: "Send feedback" })).toBeInTheDocument();
  });

  it("is in the mobile More sheet for a User with access, not without", async () => {
    installFakeApi({ users: [MEMBER_WITH_ACCESS] });
    const user = userEvent.setup();
    const { unmount } = render(<App />);
    await screen.findByRole("heading", { name: "All" });
    await user.click(screen.getByRole("button", { name: "More" }));
    const sheet = screen.getByRole("dialog", { name: "More" });
    expect(within(sheet).getByRole("button", { name: "Send feedback" })).toBeInTheDocument();
    unmount();

    installFakeApi({ users: [MEMBER_WITHOUT_ACCESS] });
    render(<App />);
    await screen.findByRole("heading", { name: "All" });
    await user.click(screen.getByRole("button", { name: "More" }));
    expect(
      within(screen.getByRole("dialog", { name: "More" })).queryByRole("button", {
        name: "Send feedback",
      }),
    ).toBeNull();
  });
});

describe("Sending feedback", () => {
  async function openForm(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
    const menu = await openAccountMenu(user);
    await user.click(within(menu).getByRole("menuitem", { name: "Send feedback" }));
    return screen.findByRole("dialog", { name: "Send feedback" });
  }

  it("sends a Bug by default, with the context the app captured", async () => {
    const api = installFakeApi({ users: [MEMBER_WITH_ACCESS] });
    window.history.replaceState(null, "", "/calendar/week");
    const user = userEvent.setup();
    render(<App />);

    const form = await openForm(user);
    expect(within(form).getByRole("radio", { name: "Bug" })).toBeChecked();
    await user.type(within(form).getByLabelText("Description"), "The timer froze");
    await user.click(within(form).getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Sent to the admins")).toBeInTheDocument();
    const sent = api.requests.find((r) => r.method === "POST" && r.url === "/api/v1/feedback");
    expect(sent?.body).toMatchObject({
      kind: "bug",
      description: "The timer froze",
      context: {
        app_version: "dev",
        route: "/calendar/week",
        user_agent: navigator.userAgent,
        viewport: { width: window.innerWidth, height: window.innerHeight },
      },
    });
    const clientTime = (sent?.body as { context: { client_time: string } }).context.client_time;
    expect(Number.isNaN(Date.parse(clientTime))).toBe(false);
  });

  it("sends a Feature Request when that kind is picked", async () => {
    const api = installFakeApi({ users: [MEMBER_WITH_ACCESS] });
    const user = userEvent.setup();
    render(<App />);

    const form = await openForm(user);
    await user.click(within(form).getByRole("radio", { name: "Feature Request" }));
    await user.type(within(form).getByLabelText("Description"), "Dark calendar");
    await user.click(within(form).getByRole("button", { name: "Send" }));

    await screen.findByText("Sent to the admins");
    expect(api.feedback).toHaveLength(1);
    expect(api.feedback[0]).toMatchObject({
      kind: "feature_request",
      description: "Dark calendar",
    });
  });

  it("does not send an empty description", async () => {
    const api = installFakeApi({ users: [MEMBER_WITH_ACCESS] });
    const user = userEvent.setup();
    render(<App />);

    const form = await openForm(user);

    expect(within(form).getByRole("button", { name: "Send" })).toBeDisabled();
    expect(api.feedback).toHaveLength(0);
  });

  it("says when the limit of 10 in 24 hours is reached", async () => {
    installFakeApi({
      users: [MEMBER_WITH_ACCESS],
      feedback: recentFeedback(MEMBER_WITH_ACCESS.id, 10),
    });
    const user = userEvent.setup();
    render(<App />);

    const form = await openForm(user);
    await user.type(within(form).getByLabelText("Description"), "One more");
    await user.click(within(form).getByRole("button", { name: "Send" }));

    expect(await within(form).findByRole("alert")).toHaveTextContent(/10 .* 24 hours/);
    expect(screen.queryByText("Sent to the admins")).toBeNull();
  });
});

describe("Settings › Users and feedback access", () => {
  const SETTINGS_USERS = "/settings/users";

  it("shows who can send feedback in a Feedback column", async () => {
    installFakeApi({
      users: [
        { ...fakeUser("root"), id: 1, is_admin: true },
        MEMBER_WITH_ACCESS,
        MEMBER_WITHOUT_ACCESS,
      ],
    });
    window.history.replaceState(null, "", SETTINGS_USERS);
    render(<App />);

    const table = await screen.findByRole("table", { name: "Users" });
    expect(within(table).getByRole("columnheader", { name: "Feedback" })).toBeInTheDocument();
    const cell = (name: string): string =>
      within(within(table).getByRole("row", { name: new RegExp(name) })).getByRole("cell", {
        name: /Always|Allowed|Not allowed/,
      }).textContent ?? "";
    expect(cell("root")).toBe("Always");
    expect(cell("bea")).toBe("Allowed");
    expect(cell("cy")).toBe("Not allowed");
  });

  it("lets an Admin allow and stop allowing a User", async () => {
    const api = installFakeApi({
      users: [{ ...fakeUser("root"), id: 1, is_admin: true }, MEMBER_WITHOUT_ACCESS],
    });
    window.history.replaceState(null, "", SETTINGS_USERS);
    const user = userEvent.setup();
    render(<App />);

    const table = await screen.findByRole("table", { name: "Users" });
    const row = (): HTMLElement => within(table).getByRole("row", { name: /cy/ });
    await user.click(within(row()).getByRole("button", { name: /actions/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Allow feedback" }));

    await waitFor(() =>
      expect(api.requests).toContainEqual(
        expect.objectContaining({
          method: "PATCH",
          body: { can_send_feedback: true },
        }),
      ),
    );
    await waitFor(() => expect(within(row()).getByText("Allowed")).toBeInTheDocument());

    await user.click(within(row()).getByRole("button", { name: /actions/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Stop allowing feedback" }));
    await waitFor(() => expect(within(row()).getByText("Not allowed")).toBeInTheDocument());
  });
});
