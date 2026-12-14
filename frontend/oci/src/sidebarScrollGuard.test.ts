import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

import { describe, expect, it } from "vitest";

// The sidebar's scroll region is a flex column. Without `flex-shrink: 0` on
// its children, a long list tree squeezes the fixed-height rows (Quick add,
// Search) instead of scrolling. jsdom has no layout, so this reads the source.
describe("sidebar scroll region", () => {
  it("keeps its direct children from shrinking", () => {
    const css = readFileSync(join(process.cwd(), "src/components/Sidebar.css"), "utf8");
    expect(css).toMatch(/\.sidebar-scroll\s*>\s*\*\s*\{[^}]*flex-shrink:\s*0/);
  });
});
