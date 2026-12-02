import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { App } from "./App";
import { FAKE_ADMIN, type FakeFeedback, fakeUser, installFakeApi } from "./test/fakeApi";

/** Rewrite with AI (ADR 0023, #618): the Admin's own Assistant provider
 * rewrites the draft; the button needs a provider and a Feedback that is not
 * Posted. */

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

async function openDraftOf(
  user: ReturnType<typeof userEvent.setup>,
  preview: RegExp,
): Promise<HTMLElement> {
  await user.click(await screen.findByRole("button", { name: preview }));
  return await screen.findByRole("region", { name: "Draft" });
}

describe("Rewrite with AI", () => {
  it("replaces the draft with the rewrite and can be reset to the original", async () => {
    const api = installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [feedback(1, { description: "Ana says it froze" })],
      assistantAvailable: true,
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);
    const draft = await openDraftOf(user, /Ana says/);

    await user.click(await within(draft).findByRole("button", { name: "Rewrite with AI" }));

    await waitFor(() =>
      expect(within(draft).getByRole("textbox", { name: "Title" })).toHaveValue("Rewritten title"),
    );
    expect(within(draft).getByRole("textbox", { name: "Body" })).toHaveValue("Rewritten body");
    expect(
      api.requests.filter((r) => r.method === "POST" && r.url.endsWith("/feedback/1/rewrite")),
    ).toHaveLength(1);

    await user.click(within(draft).getByRole("button", { name: "Reset to original" }));
    await waitFor(() =>
      expect(within(draft).getByRole("textbox", { name: "Body" })).toHaveValue("Ana says it froze"),
    );
  });

  it("shows a busy state while the rewrite runs", async () => {
    installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [feedback(1)],
      assistantAvailable: true,
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);
    const draft = await openDraftOf(user, /Report number 1/);

    await user.click(await within(draft).findByRole("button", { name: "Rewrite with AI" }));

    expect(within(draft).getByRole("button", { name: "Rewriting…" })).toBeDisabled();
    await within(draft).findByRole("button", { name: "Rewrite with AI" });
  });

  it("says so, and keeps the draft, when the provider fails", async () => {
    installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [feedback(1)],
      assistantAvailable: true,
      feedbackRewriteFails: true,
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);
    const draft = await openDraftOf(user, /Report number 1/);

    await user.click(await within(draft).findByRole("button", { name: "Rewrite with AI" }));

    expect(await within(draft).findByRole("alert")).toHaveTextContent(
      "The Assistant could not rewrite this",
    );
    expect(within(draft).getByRole("textbox", { name: "Body" })).toHaveValue("Report number 1");
  });

  it("is hidden without an Assistant provider", async () => {
    installFakeApi({ users: [FAKE_ADMIN, BEA], feedback: [feedback(1)] });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);
    const draft = await openDraftOf(user, /Report number 1/);

    await within(draft).findByRole("button", { name: "Save draft" });
    expect(within(draft).queryByRole("button", { name: "Rewrite with AI" })).toBeNull();
  });

  it("is hidden for Posted Feedback", async () => {
    installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [feedback(1, { status: "posted" })],
      assistantAvailable: true,
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);
    const draft = await openDraftOf(user, /Report number 1/);

    await within(draft).findByText("Posted Feedback can no longer be edited.");
    expect(within(draft).queryByRole("button", { name: "Rewrite with AI" })).toBeNull();
  });
});
