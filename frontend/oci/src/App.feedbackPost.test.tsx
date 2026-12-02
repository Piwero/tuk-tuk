import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { FAKE_ADMIN, type FakeFeedback, fakeUser, installFakeApi } from "./test/fakeApi";

/** Posting Feedback to GitHub from the inbox (ADR 0023, #617). */

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

const BEA = fakeUser("bea", { can_send_feedback: true });
const REPO_READY = { repository: "piwero/tuk-tuk", has_token: true };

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

describe("Posting Feedback to GitHub", () => {
  it("hides the Post button when no target repository is configured", async () => {
    installFakeApi({ users: [FAKE_ADMIN, BEA], feedback: [feedback(1)] });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    const detail = await openDetail(user, /Report number 1/);
    await within(detail).findByRole("region", { name: "Draft" });

    expect(within(detail).queryByRole("button", { name: "Post to GitHub" })).toBeNull();
  });

  it("explains a missing token instead of offering a button that fails", async () => {
    installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [feedback(1)],
      feedbackPosting: { repository: "piwero/tuk-tuk", has_token: false },
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    const detail = await openDetail(user, /Report number 1/);

    expect(await within(detail).findByText(/GitHub Token for piwero/)).toBeInTheDocument();
    expect(within(detail).getByRole("button", { name: "Post to GitHub" })).toBeDisabled();
  });

  it("disables Post while the draft has unsaved edits, and re-enables it once saved", async () => {
    installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [feedback(1, { description: "The timer froze" })],
      feedbackPosting: REPO_READY,
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    const detail = await openDetail(user, /The timer froze/);
    const post = await within(detail).findByRole("button", { name: "Post to GitHub" });
    await waitFor(() => expect(post).toBeEnabled());

    await user.type(within(detail).getByRole("textbox", { name: "Body" }), " plus an edit");

    expect(post).toBeDisabled();
    expect(within(detail).getByText(/Save the draft to post your edits/)).toBeInTheDocument();

    await user.click(within(detail).getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(post).toBeEnabled());
  });

  it("posts, opens the issue in a new tab and shows the locked, linked result", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const api = installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [feedback(1, { description: "The timer froze" })],
      feedbackPosting: REPO_READY,
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    const detail = await openDetail(user, /The timer froze/);
    await user.click(await within(detail).findByRole("button", { name: "Post to GitHub" }));

    const link = await within(detail).findByRole("link", { name: /#1/ });
    expect(link).toHaveAttribute("href", "https://github.com/piwero/tuk-tuk/issues/1");
    expect(link).toHaveAttribute("target", "_blank");
    expect(open).toHaveBeenCalledWith(
      "https://github.com/piwero/tuk-tuk/issues/1",
      "_blank",
      "noopener,noreferrer",
    );
    expect(within(detail).getByText("Posted")).toBeInTheDocument();
    expect(within(detail).queryByRole("button", { name: "Post to GitHub" })).toBeNull();
    expect(within(detail).queryByRole("button", { name: "Dismiss" })).toBeNull();
    expect(within(detail).getByLabelText("Title")).toBeDisabled();
    expect(api.requests.some((r) => r.method === "POST" && r.url.endsWith("/1/post"))).toBe(true);
  });

  it("shows the server's message when GitHub refuses", async () => {
    installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [feedback(1, { description: "The timer froze" })],
      feedbackPosting: REPO_READY,
      failPost: {
        status: 403,
        code: "github_token_lacks_issues_write",
        message: "Your GitHub Token lacks Issues: write on piwero/tuk-tuk",
      },
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    const detail = await openDetail(user, /The timer froze/);
    await user.click(await within(detail).findByRole("button", { name: "Post to GitHub" }));

    expect(await within(detail).findByRole("alert")).toHaveTextContent(
      "Your GitHub Token lacks Issues: write on piwero/tuk-tuk",
    );
    expect(within(detail).getByRole("button", { name: "Post to GitHub" })).toBeEnabled();
  });

  it("downloads the screenshots by hand once posted", async () => {
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(`${this.getAttribute("href")}|${this.getAttribute("download")}`);
    });
    installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [
        feedback(1, {
          description: "The timer froze",
          status: "posted",
          issue_number: 9,
          issue_url: "https://github.com/piwero/tuk-tuk/issues/9",
          screenshots: [
            { id: 7, content_type: "image/png", size: 10 },
            { id: 8, content_type: "image/jpeg", size: 10 },
          ],
        }),
      ],
      feedbackPosting: REPO_READY,
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    const detail = await openDetail(user, /The timer froze/);
    await user.click(within(detail).getByRole("button", { name: "Download screenshots" }));

    expect(clicked).toEqual([
      "/api/v1/feedback/1/screenshots/7|feedback-1-screenshot-1.png",
      "/api/v1/feedback/1/screenshots/8|feedback-1-screenshot-2.jpg",
    ]);
  });

  it("links the issue from the inbox row and from My Feedback", async () => {
    const posted = feedback(1, {
      description: "The timer froze",
      status: "posted",
      issue_number: 9,
      issue_url: "https://github.com/piwero/tuk-tuk/issues/9",
    });
    installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [posted],
      feedbackPosting: REPO_READY,
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const { unmount } = render(<App />);
    const table = await screen.findByRole("table", { name: "Feedback" });
    expect(within(table).getByRole("link", { name: "#9" })).toHaveAttribute(
      "href",
      "https://github.com/piwero/tuk-tuk/issues/9",
    );
    unmount();

    installFakeApi({
      users: [BEA, FAKE_ADMIN],
      feedback: [posted],
    });
    window.history.replaceState(null, "", "/settings/my-feedback");
    render(<App />);
    const list = await screen.findByRole("region", { name: "My feedback" });
    expect(await within(list).findByRole("link", { name: "#9" })).toHaveAttribute(
      "href",
      "https://github.com/piwero/tuk-tuk/issues/9",
    );
  });
});
