import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";

import { describe, expect, it } from "vitest";

const css = readFileSync(join(resolve(process.cwd(), "src"), "primitives.css"), "utf8");

describe("button press motion", () => {
  it("scales buttons only when the user has not asked for reduced motion", () => {
    const gate = "@media (prefers-reduced-motion: no-preference)";
    const outside = css.split(gate)[0] ?? "";
    // The celebration keyframes use scale(); the press rule must not sit outside the gate.
    expect(outside).not.toMatch(/:active[^{]*\{[^}]*scale\(0\.97\)/);
    const inside = css.split(gate)[1] ?? "";
    expect(inside).toMatch(/:active[^{]*\{[^}]*transform:\s*scale\(0\.97\)/);
  });

  it("lifts cards only when the user has not asked for reduced motion", () => {
    const gate = "@media (prefers-reduced-motion: no-preference)";
    expect(css.split(gate)[0] ?? "").not.toMatch(/\.kanban-card:hover[^{]*\{[^}]*translateY/);
    expect(css.split(gate)[1] ?? "").toMatch(/\.kanban-card:hover[^{]*\{[^}]*translateY\(-2px\)/);
  });
});
