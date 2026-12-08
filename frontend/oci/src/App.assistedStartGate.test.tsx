// #574 release gate: cross-surface safety checks for assisted start. These
// supplement the per-ticket tests in App.checkItemSuggestions.test.tsx and
// App.brainDump.test.tsx; they cover switching, refresh, repetition, outage
// and ordinary capture.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";
import * as api from "./api";
import { fakeTask, installFakeApi } from "./test/fakeApi";

beforeEach(() => vi.restoreAllMocks());

const CONFIG = {
  base_url: "https://provider.example/v1",
  model: "configured-model",
  api_key_set: true,
};

type Call = { url: string; method: string; body: unknown };

function stubAssistant(
  tasks: ReturnType<typeof fakeTask>[],
  suggest: () => Promise<Response> | Response,
): Call[] {
  installFakeApi({ tasks });
  const original = vi.mocked(globalThis.fetch).getMockImplementation()!;
  const calls: Call[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (url.endsWith("/assistant/config")) return new Response(JSON.stringify(CONFIG));
    if (url.endsWith("/assistant/check-item-suggestions")) return suggest();
    return original(input, init);
  });
  return calls;
}
const writesOf = (calls: Call[]) =>
  calls.filter((c) => c.method === "POST" && c.url.endsWith("/check-items"));
const reply = (taskId: number, titles: string[]) =>
  new Response(
    JSON.stringify({
      message: "Steps",
      suggestions: [{ type: "add_check_items", task_id: taskId, check_item_titles: titles }],
    }),
  );

async function openSuggestions(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click(await screen.findByRole("button", { name: `Open details for ${title}` }));
  await user.click(await screen.findByRole("button", { name: "Suggest Check Items" }));
  return screen.getByRole("region", { name: "Check Item Suggestions" });
}

it("switching Tasks discards unaccepted Suggestions without any write", async () => {
  const a = fakeTask("Task A");
  const b = fakeTask("Task B");
  const calls = stubAssistant([a, b], () => reply(a.id, ["Pack socks"]));
  const user = userEvent.setup();
  render(<App />);
  const region = await openSuggestions(user, "Task A");
  await user.click(within(region).getByRole("button", { name: "Suggest steps" }));
  await within(region).findByLabelText("Step 1.1");
  await user.click(await screen.findByRole("button", { name: "Open details for Task B" }));
  expect(screen.queryByRole("region", { name: "Check Item Suggestions" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Open details for Task A" }));
  expect(screen.queryByLabelText("Step 1.1")).not.toBeInTheDocument();
  expect(writesOf(calls)).toHaveLength(0);
});

it("a response arriving after the Task switch is ignored", async () => {
  const a = fakeTask("Task A");
  const b = fakeTask("Task B");
  let release: (r: Response) => void = () => {};
  const calls = stubAssistant(
    [a, b],
    () => new Promise<Response>((resolve) => (release = resolve)),
  );
  const user = userEvent.setup();
  render(<App />);
  const region = await openSuggestions(user, "Task A");
  await user.click(within(region).getByRole("button", { name: "Suggest steps" }));
  await user.click(await screen.findByRole("button", { name: "Open details for Task B" }));
  release(reply(a.id, ["Late step"]));
  await user.click(await screen.findByRole("button", { name: "Open details for Task A" }));
  expect(screen.queryByLabelText("Step 1.1")).not.toBeInTheDocument();
  expect(screen.queryByText("Late step")).not.toBeInTheDocument();
  expect(writesOf(calls)).toHaveLength(0);
});

it("refresh after a reviewed Suggestion replays nothing", async () => {
  const a = fakeTask("Task A");
  const calls = stubAssistant([a], () => reply(a.id, ["Pack socks"]));
  const user = userEvent.setup();
  const view = render(<App />);
  const region = await openSuggestions(user, "Task A");
  await user.click(within(region).getByRole("button", { name: "Suggest steps" }));
  await within(region).findByLabelText("Step 1.1");
  view.unmount();
  render(<App />);
  await screen.findByRole("button", { name: "Open details for Task A" });
  expect(screen.queryByLabelText("Step 1.1")).not.toBeInTheDocument();
  expect(writesOf(calls)).toHaveLength(0);
});

it("repeated acceptance clicks write each step once", async () => {
  const a = fakeTask("Task A");
  const calls = stubAssistant([a], () => reply(a.id, ["One", "Two"]));
  const user = userEvent.setup();
  render(<App />);
  const region = await openSuggestions(user, "Task A");
  await user.click(within(region).getByRole("button", { name: "Suggest steps" }));
  await within(region).findByLabelText("Step 1.1");
  await user.dblClick(within(region).getByRole("button", { name: "Add" }));
  await within(region).findByText("Saved 2 Check Items.");
  expect(writesOf(calls).map((c) => (c.body as { title: string }).title)).toEqual(["One", "Two"]);
});

it("manual Check Items still work when the Assistant is failing", async () => {
  const a = fakeTask("Task A");
  const calls = stubAssistant([a], () => new Response("{}", { status: 503 }));
  const user = userEvent.setup();
  render(<App />);
  const region = await openSuggestions(user, "Task A");
  await user.click(within(region).getByRole("button", { name: "Suggest steps" }));
  await within(region).findByText(/Assistant unavailable. Task unchanged/);
  await user.type(screen.getByRole("textbox", { name: "Add a check item" }), "Manual step{Enter}");
  await waitFor(() => expect(writesOf(calls)).toHaveLength(1));
});

it("ordinary Quick add Enter never calls brain-dump or any Assistant endpoint", async () => {
  const calls = stubAssistant([], () => new Response("{}", { status: 500 }));
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole("link", { name: "Inbox" }));
  await user.click(await screen.findByRole("button", { name: "Quick add" }));
  const dialog = await screen.findByRole("dialog", { name: "Quick add" });
  await user.type(within(dialog).getByLabelText("Title"), "Call the plumber{Enter}");
  await waitFor(() =>
    expect(calls.filter((c) => c.method === "POST" && c.url.endsWith("/tasks"))).toHaveLength(1),
  );
  expect(calls.filter((c) => /brain-dump|check-item-suggestions/.test(c.url))).toHaveLength(0);
});

async function openBrainDump(): Promise<void> {
  const nav = await screen.findByRole("navigation", { name: "Views" });
  fireEvent.click(await within(nav).findByRole("link", { name: "Assistant" }));
  fireEvent.click(await screen.findByRole("button", { name: "Brain dump to Tasks" }));
  await screen.findByText(/local-model/);
}
function brainDumpSetup() {
  installFakeApi({ assistantAvailable: true });
  vi.spyOn(api, "fetchAssistantConfig").mockResolvedValue({
    base_url: "http://localhost:11434/v1",
    model: "local-model",
    api_key_set: true,
    planning_preferences: null,
  });
  return vi.spyOn(api, "createTaskIdempotently").mockResolvedValue(fakeTask("Saved"));
}
const draft: api.BrainDumpDraft = {
  type: "create_task",
  title: "Call dentist",
  list_name: null,
  tag_names: [],
  priority: "none",
  start_date: null,
  due_date: null,
  is_all_day: false,
  time_zone: null,
};

it("Enter in the brain-dump textarea sends nothing", async () => {
  const save = brainDumpSetup();
  const suggest = vi.spyOn(api, "postBrainDump");
  render(<App />);
  await openBrainDump();
  const box = screen.getByLabelText("Pasted text");
  fireEvent.change(box, { target: { value: "Call dentist" } });
  fireEvent.keyDown(box, { key: "Enter", code: "Enter" });
  fireEvent.keyUp(box, { key: "Enter", code: "Enter" });
  expect(suggest).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it("cancelling a brain dump while the provider is in flight ignores the late result", async () => {
  const save = brainDumpSetup();
  let release: (v: Awaited<ReturnType<typeof api.postBrainDump>>) => void = () => {};
  vi.spyOn(api, "postBrainDump").mockImplementation(
    () => new Promise((resolve) => (release = resolve)),
  );
  render(<App />);
  await openBrainDump();
  fireEvent.change(screen.getByLabelText("Pasted text"), { target: { value: "Call dentist" } });
  fireEvent.click(screen.getByRole("button", { name: "Suggest Tasks" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel brain dump" }));
  release({ message: "Review", discarded_count: 0, suggestions: [draft] });
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByLabelText("Task title")).not.toBeInTheDocument();
  expect(save).not.toHaveBeenCalled();
});

it("the Assistant composer that hosts the brain dump meets the 44px phone floor", async () => {
  // jsdom applies no stylesheet, so (like tapTargetGuard.test.ts) read the source.
  const { readStylesheets } = await import("./test/stylesheets");
  expect(readStylesheets()).toMatch(
    /@media \(max-width: 720px\)\s*\{[^@]*?\.assistant-composer input\s*\{[^}]*min-height:\s*var\(--tap-target\)/,
  );
});

it("Check Item titles can wrap so the Task sheet never scrolls sideways at 200% zoom", async () => {
  // Observed in Chrome at 195x422 DPR 2: the title's longest word plus two 44px
  // row actions made the sheet 3px wider than its column.
  const { readStylesheets } = await import("./test/stylesheets");
  expect(readStylesheets()).toMatch(
    /\.check-items li > span:not\(\.row-actions\)\s*\{[^}]*overflow-wrap:\s*anywhere/,
  );
});

it("double-clicking Save Task creates one Task", async () => {
  const save = brainDumpSetup();
  vi.spyOn(api, "postBrainDump").mockResolvedValue({
    message: "Review",
    discarded_count: 0,
    suggestions: [draft],
  });
  render(<App />);
  await openBrainDump();
  fireEvent.change(screen.getByLabelText("Pasted text"), { target: { value: "Call dentist" } });
  fireEvent.click(screen.getByRole("button", { name: "Suggest Tasks" }));
  const button = await screen.findByRole("button", { name: "Save Task" });
  fireEvent.click(button);
  fireEvent.click(button);
  await screen.findByText("Task saved.");
  expect(save).toHaveBeenCalledTimes(1);
});
