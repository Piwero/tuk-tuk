import { describe, expect, it } from "vitest";

import { cssRuleBody, readStylesheets } from "./test/stylesheets";

/* A completed Habit reads green at a glance on Today, as it already does on
 * the Habits page. jsdom applies no CSS, so this reads the sources. */
const css = readStylesheets();

describe("completed Habit on Today", () => {
  it("fills the Day rail check control with the success colour", () => {
    const rule = cssRuleBody(css, '.rail-habit-check[aria-pressed="true"]');
    expect(rule).toContain("background: var(--success)");
    expect(rule).toContain("color: var(--text-on-fill)");
  });

  it("washes the phone chip in success, not accent", () => {
    const rule = cssRuleBody(css, '.habit-chip[aria-pressed="true"]');
    expect(rule).toContain("var(--success-soft)");
    expect(rule).not.toContain("accent");
  });
});
