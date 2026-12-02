import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { installFakeApi, type FakeApiState } from "./test/fakeApi";

// Note: fetch stays stubbed across tests (each test installs a fresh fake).
afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

const CONFIGURED_ASSISTANT = {
  assistantBaseUrl: "https://api.openai.com/v1",
  assistantModel: "gpt-4o-mini",
  assistantApiKeySet: true,
};

async function openAssistSection(): Promise<{
  user: ReturnType<typeof userEvent.setup>;
  section: HTMLElement;
}> {
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole("button", { name: "Account menu" }));
  await user.click(screen.getByRole("menuitem", { name: "My account" }));
  const section = await screen.findByRole("region", { name: "Assist" });
  return { user, section };
}

function assistConfigWrites(api: FakeApiState): unknown[] {
  return api.requests
    .filter((r) => r.method === "PUT" && r.url === "/api/v1/assist/config")
    .map((r) => r.body);
}

describe("Assist settings (ADR 0005, as amended)", () => {
  it("explains what Assist does and that it uses the Assistant's model", async () => {
    installFakeApi(CONFIGURED_ASSISTANT);
    const { section } = await openAssistSection();

    expect(within(section).getByText(/Quick-Add/)).toBeInTheDocument();
    expect(within(section).getByText(/gpt-4o-mini/)).toBeInTheDocument();
  });

  it("is off by default", async () => {
    installFakeApi(CONFIGURED_ASSISTANT);
    const { section } = await openAssistSection();

    expect(within(section).getByRole("checkbox", { name: "Enable Assist" })).not.toBeChecked();
    expect(within(section).getByText("Off")).toBeInTheDocument();
  });

  it("shows a saved switch as on", async () => {
    installFakeApi({ ...CONFIGURED_ASSISTANT, assistEnabled: true });
    const { section } = await openAssistSection();

    expect(within(section).getByRole("checkbox", { name: "Enable Assist" })).toBeChecked();
    expect(within(section).getByText("On")).toBeInTheDocument();
  });

  it("saves switching it on, then off", async () => {
    const api = installFakeApi(CONFIGURED_ASSISTANT);
    const { user, section } = await openAssistSection();
    const toggle = within(section).getByRole("checkbox", { name: "Enable Assist" });

    await user.click(toggle);
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(toggle).not.toBeChecked();

    expect(assistConfigWrites(api)).toEqual([{ enabled: true }, { enabled: false }]);
    expect(api.assistEnabled).toBe(false);
  });

  it("can't be switched on until the Assistant has a provider", async () => {
    installFakeApi({});
    const { section } = await openAssistSection();

    expect(within(section).getByRole("checkbox", { name: "Enable Assist" })).toBeDisabled();
    expect(within(section).getByText(/Set up the Assistant/)).toBeInTheDocument();
  });

  it("has no provider or model fields of its own", async () => {
    installFakeApi(CONFIGURED_ASSISTANT);
    const { section } = await openAssistSection();

    expect(within(section).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(section).queryByRole("combobox")).not.toBeInTheDocument();
  });
});
