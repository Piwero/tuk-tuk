import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { FAKE_ADMIN, type FakeFeedback, fakeUser, installFakeApi } from "./test/fakeApi";

/** Screenshots on Feedback (ADR 0023, #615): paste, drop or pick up to 3
 * PNG/JPEG/WebP images of 5 MB, remove thumbnails before sending, and the
 * Admin sees them in the inbox detail. */

const BEA = fakeUser("bea", { can_send_feedback: true });
const FEEDBACK = "/api/v1/feedback";

beforeEach(() => {
  let counter = 0;
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: () => `blob:thumb-${(counter += 1)}`,
      revokeObjectURL: () => undefined,
    }),
  );
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

function image(name: string, type = "image/png", size = 10): File {
  const file = new File(["x"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

async function openForm(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(await screen.findByRole("button", { name: "Account menu" }));
  const menu = screen.getByRole("menu", { name: "Account menu" });
  await user.click(within(menu).getByRole("menuitem", { name: "Send feedback" }));
  return screen.findByRole("dialog", { name: "Send feedback" });
}

function picker(form: HTMLElement): HTMLInputElement {
  return form.querySelector<HTMLInputElement>("input[type=file]") as HTMLInputElement;
}

describe("Attaching screenshots", () => {
  it("adds a thumbnail for each picked file and removes one on request", async () => {
    installFakeApi({ users: [BEA] });
    const user = userEvent.setup();
    render(<App />);
    const form = await openForm(user);

    await user.upload(picker(form), [image("one.png"), image("two.jpg", "image/jpeg")]);

    expect(within(form).getByRole("img", { name: "one.png" })).toBeInTheDocument();
    expect(within(form).getByRole("img", { name: "two.jpg" })).toBeInTheDocument();
    await user.click(within(form).getByRole("button", { name: "Remove one.png" }));
    expect(within(form).queryByRole("img", { name: "one.png" })).toBeNull();
    expect(within(form).getByRole("img", { name: "two.jpg" })).toBeInTheDocument();
  });

  it("adds an image pasted from the clipboard", async () => {
    installFakeApi({ users: [BEA] });
    const user = userEvent.setup();
    render(<App />);
    const form = await openForm(user);

    fireEvent.paste(within(form).getByLabelText("Description"), {
      clipboardData: { files: [image("pasted.png")], items: [], types: ["Files"] },
    });

    expect(await within(form).findByRole("img", { name: "pasted.png" })).toBeInTheDocument();
  });

  it("adds an image dropped on the form", async () => {
    installFakeApi({ users: [BEA] });
    const user = userEvent.setup();
    render(<App />);
    const form = await openForm(user);

    fireEvent.drop(within(form).getByTestId("feedback-dropzone"), {
      dataTransfer: { files: [image("dropped.webp", "image/webp")], types: ["Files"] },
    });

    expect(await within(form).findByRole("img", { name: "dropped.webp" })).toBeInTheDocument();
  });

  it("refuses a fourth screenshot", async () => {
    installFakeApi({ users: [BEA] });
    const user = userEvent.setup();
    render(<App />);
    const form = await openForm(user);

    await user.upload(picker(form), [image("1.png"), image("2.png"), image("3.png")]);
    await user.upload(picker(form), image("4.png"));

    expect(await within(form).findByRole("alert")).toHaveTextContent(/up to 3/i);
    expect(within(form).queryByRole("img", { name: "4.png" })).toBeNull();
  });

  it("refuses a file over 5 MB", async () => {
    installFakeApi({ users: [BEA] });
    const user = userEvent.setup();
    render(<App />);
    const form = await openForm(user);

    await user.upload(picker(form), image("big.png", "image/png", 5 * 1024 * 1024 + 1));

    expect(await within(form).findByRole("alert")).toHaveTextContent(/big\.png.*5 MB/);
    expect(within(form).queryByRole("img", { name: "big.png" })).toBeNull();
  });

  it("refuses a file that is not PNG, JPEG or WebP", async () => {
    installFakeApi({ users: [BEA] });
    const user = userEvent.setup({ applyAccept: false });
    render(<App />);
    const form = await openForm(user);

    await user.upload(picker(form), image("notes.gif", "image/gif"));

    expect(await within(form).findByRole("alert")).toHaveTextContent(
      /notes\.gif.*PNG, JPEG or WebP/,
    );
    expect(within(form).queryByRole("img", { name: "notes.gif" })).toBeNull();
  });

  it("sends the screenshots as multipart with the text", async () => {
    const api = installFakeApi({ users: [BEA] });
    const user = userEvent.setup();
    render(<App />);
    const form = await openForm(user);
    await user.type(within(form).getByLabelText("Description"), "Look at this");
    await user.upload(picker(form), [image("one.png"), image("two.png")]);
    await user.click(within(form).getByRole("button", { name: "Remove two.png" }));

    await user.click(within(form).getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Sent to the admins")).toBeInTheDocument();
    const sent = api.requests.find((r) => r.method === "POST" && r.url === FEEDBACK);
    expect(sent?.body).toMatchObject({
      description: "Look at this",
      screenshots: [{ name: "one.png", type: "image/png" }],
    });
    expect(api.feedback[0]?.screenshots).toHaveLength(1);
  });

  it("shows the server's reason when it refuses the screenshots", async () => {
    installFakeApi({ users: [BEA], failScreenshots: "screenshot_type_not_allowed" });
    const user = userEvent.setup();
    render(<App />);
    const form = await openForm(user);
    await user.type(within(form).getByLabelText("Description"), "Look at this");
    await user.upload(picker(form), image("one.png"));

    await user.click(within(form).getByRole("button", { name: "Send" }));

    expect(await within(form).findByRole("alert")).toHaveTextContent(/PNG, JPEG or WebP/);
  });
});

describe("Screenshots in the Admin inbox", () => {
  const withShots: FakeFeedback = {
    id: 1,
    user_id: BEA.id,
    kind: "bug",
    description: "The timer froze",
    status: "new",
    created_at: "2026-05-01T09:30:00Z",
    context: {
      app_version: "3.8.7",
      route: "/",
      user_agent: "ua",
      viewport: { width: 1, height: 1 },
      client_time: "2026-05-01T09:30:00Z",
    },
    screenshots: [
      { id: 7, content_type: "image/png", size: 10 },
      { id: 8, content_type: "image/jpeg", size: 20 },
    ],
  };

  it("shows each image in the detail, served from the screenshot endpoint", async () => {
    installFakeApi({ users: [FAKE_ADMIN, BEA], feedback: [withShots] });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: /The timer froze/ }));

    const detail = await screen.findByRole("region", { name: "Feedback detail" });
    const images = within(detail).getAllByRole("img");
    expect(images.map((img) => img.getAttribute("src"))).toEqual([
      "/api/v1/feedback/1/screenshots/7",
      "/api/v1/feedback/1/screenshots/8",
    ]);
  });

  it("shows no screenshot section when there are none", async () => {
    installFakeApi({
      users: [FAKE_ADMIN, BEA],
      feedback: [{ ...withShots, screenshots: [] }],
    });
    window.history.replaceState(null, "", "/settings/feedback");
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: /The timer froze/ }));

    const detail = await screen.findByRole("region", { name: "Feedback detail" });
    expect(within(detail).queryByRole("img")).toBeNull();
  });
});
