import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { fakeHabit, installFakeApi } from "./test/fakeApi";

/* A tap that completes a Habit's day bursts a small firework from the
 * control that was tapped, on every screen that writes a Check-in. Undoing,
 * or a step that leaves a Numeric Habit short of its Target, stays quiet. */

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date(2026, 6, 3, 12));
});
afterEach(() => vi.useRealTimers());

const bursts = () => document.querySelectorAll(".celebration");
const celebrated = () => waitFor(() => expect(bursts().length).toBeGreaterThan(0));

async function openToday(): Promise<void> {
  window.history.replaceState(null, "", "/today");
  render(<App />);
  await screen.findByRole("heading", { name: "Today" });
}

async function openHabits(): Promise<void> {
  render(<App />);
  const nav = await screen.findByRole("navigation", { name: "Views" });
  fireEvent.click(within(nav).getByRole("link", { name: "Habits" }));
  await screen.findByRole("heading", { name: "Habits" });
}

describe("Habit completion celebration", () => {
  it("bursts when the Day rail card checks a Habit in, not when it undoes it", async () => {
    installFakeApi({ habits: [fakeHabit("Meditate")] });
    await openToday();
    const card = await screen.findByRole("region", { name: "Habits" });

    fireEvent.click(await within(card).findByRole("button", { name: "Check in Meditate" }));
    await celebrated();

    document.querySelectorAll(".celebration").forEach((b) => b.remove());
    fireEvent.click(await within(card).findByRole("button", { name: "Undo Meditate" }));
    await within(card).findByRole("button", { name: "Check in Meditate" });
    expect(bursts()).toHaveLength(0);
  });

  it("bursts only on the step that meets a Numeric Habit's Target", async () => {
    installFakeApi({
      habits: [fakeHabit("Water", { type: "numeric", target: 2, step: 1, unit: "glasses" })],
    });
    await openToday();
    const card = await screen.findByRole("region", { name: "Habits" });

    fireEvent.click(await within(card).findByRole("button", { name: "Add 1 to Water" }));
    await within(card).findByText("1/2 glasses");
    expect(bursts()).toHaveLength(0);

    fireEvent.click(within(card).getByRole("button", { name: "Add 1 to Water" }));
    await within(card).findByText("2/2 glasses");
    await celebrated();
  });

  it("bursts from the phone chip strip", async () => {
    installFakeApi({ habits: [fakeHabit("Meditate")] });
    await openToday();
    const strip = await screen.findByRole("list", { name: "Today's Habits" });

    fireEvent.click(await within(strip).findByRole("button", { name: "Check in Meditate" }));
    await celebrated();
  });

  it("bursts from the Habits week grid", async () => {
    installFakeApi({ habits: [fakeHabit("Meditate")] });
    await openHabits();

    fireEvent.click(
      await screen.findByRole("button", { name: "Meditate, Friday, Jul 3: not yet checked in" }),
    );
    await celebrated();
  });

  it("bursts from a Habit's history month", async () => {
    installFakeApi({ habits: [fakeHabit("Meditate")] });
    await openHabits();
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Meditate" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "History Meditate" }));

    fireEvent.click(await screen.findByRole("button", { name: "2026-07-02" }));
    await celebrated();
  });
});
