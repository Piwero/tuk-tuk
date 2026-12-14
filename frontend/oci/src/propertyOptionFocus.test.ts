import { describe, expect, it } from "vitest";

import { cssRuleBody, readStylesheets } from "./test/stylesheets";

/** jsdom applies no stylesheet, so like tapTargetGuard.test.ts this asserts
 * against the CSS source. A keyboard user arrowing through a property
 * Popover's options must see a focus indicator stronger than a bg tint. The
 * Popover has `overflow: auto` with `--space-1` (4px) padding, so the 3px
 * `--focus-ring` fits inside its padding box and is not clipped. */
const css = readStylesheets();

describe("property option focus indicator", () => {
  it("does not suppress the outline without a replacement ring", () => {
    const focus = cssRuleBody(css, ".property-option:focus-visible");
    expect(focus).toContain("box-shadow: var(--focus-ring)");
  });

  it("keeps hover as a plain tint with no ring", () => {
    const hover = cssRuleBody(css, ".property-option:hover");
    expect(hover).not.toContain("box-shadow");
  });
});
