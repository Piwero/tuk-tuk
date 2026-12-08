import { readStylesheets } from "./test/stylesheets";
import { describe, expect, it } from "vitest";

/** A Check Item title must be able to wrap so the Task sheet never scrolls
 * sideways at 200% zoom (issue #574). Observed in Chrome at 195x422 DPR 2:
 * the title's longest word plus two 44px row actions made the sheet 3px
 * wider than its column.
 *
 * jsdom applies no stylesheet, so a rendered span's wrapping is
 * unobservable in component tests. Like `contentColumn.test.ts` and
 * `tapTargetGuard.test.ts`, this reads the stylesheets off disk and asserts
 * against the CSS source text. */

const css: string = readStylesheets();

describe("Check Item title wrapping (issue #574)", () => {
  it("lets the title shrink and break long words", () => {
    expect(css).toMatch(
      /\.check-items li > span:not\(\.row-actions\)\s*\{[^}]*min-width:\s*0[^}]*overflow-wrap:\s*anywhere/,
    );
  });
});
