import { readStylesheets } from "./test/stylesheets";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";

import { describe, expect, it } from "vitest";

/** The 44px `--tap-target` floor (issue #168) is applied inside `@media
 * (hover: none), (pointer: coarse)` blocks in index.css, but those blocks
 * only reach the sidebar, row actions, Goal cards and Folder rows. The main
 * header, the filter row and any Modal are never touched by them, so a
 * control there can ship under 44px and nothing catches it (issue #286).
 *
 * Two reasons this can't be tested the usual way:
 * - jsdom applies no stylesheet, so a rendered control's height is
 *   unobservable in component tests.
 * - A desktop browser at a phone-width viewport reports `pointer: fine`, so
 *   the coarse-only media query never runs there — DevTools' device toolbar
 *   gives a false pass.
 *
 * So, like `contentColumn.test.ts` and the due-date-chip tests in
 * TaskRow.test.tsx, this reads index.css/tokens.css off disk and asserts
 * against the CSS source text directly: it keys off the *mobile breakpoint*
 * (`@media (max-width: 720px)`), not `pointer: coarse` alone, since a
 * touch-capable laptop/tablet reporting `pointer: fine` gets the same floor
 * per the ticket's scope note. */

const css: string = readStylesheets();
const tokensCss: string = readFileSync(resolve(process.cwd(), "src/tokens.css"), "utf8");

const TAP_TARGET = 44;

/** `--name: value;` pairs from tokens.css, so a declaration like `width:
 * var(--tap-target)` resolves to a comparable px number. */
function tokenMap(): Map<string, string> {
  const map = new Map<string, string>();
  const re = /(--[\w-]+):\s*([^;]+);/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tokensCss)) !== null) {
    const name = m[1] as string;
    const value = (m[2] as string).replace(/\/\*[\s\S]*?\*\//g, "").trim();
    map.set(name, value);
  }
  return map;
}

const tokens = tokenMap();

function resolvePx(raw: string): number | null {
  const value = raw.trim();
  const varMatch = /^var\((--[\w-]+)\)$/.exec(value);
  if (varMatch) {
    const resolved = tokens.get(varMatch[1] as string);
    return resolved === undefined ? null : resolvePx(resolved);
  }
  // `calc((<a> - <b>) / <n>)` — the house form for deriving a padding from
  // the tap-target token rather than hard-coding the halved remainder (see
  // `.habit-strip button.heatmap-day`). Tokens are substituted first, so the
  // operands can be `var(...)`; only this one shape is understood, and
  // anything else reads as "not a px value" rather than being guessed at.
  if (value.startsWith("calc(")) {
    const substituted = value.replace(/var\((--[\w-]+)\)/g, (_, name: string) =>
      (tokens.get(name) ?? "?").trim(),
    );
    const calcMatch = /^calc\(\s*\(\s*([\d.]+)px\s*-\s*([\d.]+)px\s*\)\s*\/\s*([\d.]+)\s*\)$/.exec(
      substituted,
    );
    if (calcMatch === null) return null;
    const divisor = parseFloat(calcMatch[3] as string);
    if (divisor === 0) return null;
    return (parseFloat(calcMatch[1] as string) - parseFloat(calcMatch[2] as string)) / divisor;
  }
  const pxMatch = /^([\d.]+)px$/.exec(value);
  return pxMatch ? parseFloat(pxMatch[1] as string) : null;
}

/** Splits a CSS selector list on top-level commas — paren-aware, so a
 * `:has(a, b)` argument list doesn't get mistaken for two selectors. */
function splitSelectors(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const char = list[i];
    if (char === "(") depth++;
    else if (char === ")") depth--;
    else if (char === "," && depth === 0) {
      parts.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(list.slice(start).trim());
  return parts.filter((selector) => selector.length > 0);
}

interface Rule {
  selectors: string[];
  declBody: string;
  index: number;
  /** The media-query list of each enclosing `@media`, outermost first. A
   * rule only applies where every one of them holds. */
  conditions: string[];
  /** The query of each enclosing `@container`, outermost first — the #289
   * title sizing lives inside one, so the grid band it excludes has to be
   * modelled rather than ignored. */
  containers: string[];
}

/** Every leaf rule in index.css — including ones nested inside `@media`,
 * since `[^{}]*` can't cross into a further-nested brace, so this only ever
 * matches an innermost `selector { declarations }` block, at any nesting
 * depth. A section-header comment sitting right before a selector (e.g.
 * `/* -- Main header -- *\/\n.main-header {`) is stripped out of the
 * selector-list capture so it doesn't get parsed as part of a selector.
 *
 * Each rule carries its enclosing `@media` conditions, so a declaration can
 * be asked about at a particular viewport rather than "anywhere in the
 * file" — the difference between "sized on a phone" and "sized on the
 * desktop the ticket says must not change". Tracked by walking the braces
 * the match landed between, which is cheap and exact enough here: the
 * stylesheet nests at most two levels deep. */
function allRules(): Rule[] {
  const rules: Rule[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css)) !== null) {
    const selectorList = (m[1] as string).replace(/\/\*[\s\S]*?\*\//g, "").trim();
    if (selectorList.length === 0) continue;
    const queries = enclosingQueries(m.index);
    rules.push({
      selectors: splitSelectors(selectorList),
      declBody: m[2] as string,
      index: m.index,
      conditions: queries.media,
      containers: queries.containers,
    });
  }
  return rules;
}

/** The media-query list of every `@media`, and the query of every
 * `@container`, still open at `index` — outermost first. Walks the text
 * from the top, pushing a prelude on `{` and popping on `}`. */
function enclosingQueries(index: number): { media: string[]; containers: string[] } {
  const open: ({ media: string } | { container: string } | null)[] = [];
  const re = /\/\*[\s\S]*?\*\/|([^{}]*)\{|\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css)) !== null && m.index < index) {
    if (m[0] === "}") {
      open.pop();
    } else if (m[0].endsWith("{")) {
      const prelude = (m[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").trim();
      const media = /^@media\s+(.+)$/.exec(prelude);
      if (media !== null) {
        open.push({ media: media[1] as string });
        continue;
      }
      const container = /^@container\s+(.+)$/.exec(prelude);
      open.push(container === null ? null : { container: container[1] as string });
    }
  }
  return {
    media: open.flatMap((entry) => (entry !== null && "media" in entry ? [entry.media] : [])),
    containers: open.flatMap((entry) =>
      entry !== null && "container" in entry ? [entry.container] : [],
    ),
  };
}

const rules = allRules();

/** The two viewports this guard reasons about: a phone under a finger, and
 * the desktop the ticket says must be left alone. `listWidth` is the width
 * of the `.tasks` list, the `tasklist` query container: at phone width the
 * mobile block pads `main` with `var(--space-4)` (16px) a side, so
 * 390 − 2×16 = 358, under the 620px grid floor; on desktop only which side
 * of that floor the list falls on matters, not its exact width. */
interface Viewport {
  width: number;
  coarsePointer: boolean;
  listWidth: number;
}

const PHONE: Viewport = { width: 390, coarsePointer: true, listWidth: 358 };
const DESKTOP: Viewport = { width: 1440, coarsePointer: false, listWidth: 1000 };
/** A phone-width viewport on a device reporting `pointer: fine` — the case
 * coarse-only gating misses (issue #289): a touch-capable laptop or tablet
 * gets the same floor through the mobile breakpoint alone. */
const PHONE_FINE_POINTER: Viewport = { width: 390, coarsePointer: false, listWidth: 358 };
/** The 620–720px band where the row is still the fixed 36px grid: a 44px
 * title would bleed into the rows above and below instead of claiming
 * existing space (code review on #289), so the title sizing stops at the
 * grid's own query and this viewport must see none of it — while the
 * header controls keep their floor. */
const GRID_BAND: Viewport = { width: 700, coarsePointer: false, listWidth: 660 };

/** Whether one `(feature: value)` holds at `viewport`. Anything this
 * doesn't model (`prefers-reduced-motion`, `prefers-color-scheme`…) reads
 * as false, so an unmodelled query can never be mistaken for sizing that
 * applies. */
function featureHolds(feature: string, viewport: Viewport): boolean {
  const [rawName, rawValue] = feature.split(":");
  const name = (rawName ?? "").trim();
  const value = (rawValue ?? "").trim();
  if (name === "max-width") {
    const px = resolvePx(value);
    return px !== null && viewport.width <= px;
  }
  if (name === "min-width") {
    const px = resolvePx(value);
    return px !== null && viewport.width >= px;
  }
  if (name === "pointer") {
    return viewport.coarsePointer ? value === "coarse" : value === "fine";
  }
  if (name === "hover") {
    return viewport.coarsePointer ? value === "none" : value === "hover";
  }
  return false;
}

/** Whether a media-query list holds at `viewport`: any comma-separated
 * query all of whose features hold. */
function queryHolds(list: string, viewport: Viewport): boolean {
  return splitSelectors(list).some((query) => {
    const features = [...query.matchAll(/\(([^)]*)\)/g)].map((match) => match[1] as string);
    return features.length > 0 && features.every((feature) => featureHolds(feature, viewport));
  });
}

/** Whether a `@container` query holds at `viewport`. This guard only needs
 * the `tasklist` container's single shape — `(min-width: 620px)`, possibly
 * wrapped in `not (...)` for the complement the #289 title sizing is
 * scoped to. Anything else reads as false, so an unmodelled query can
 * never be mistaken for sizing that applies. */
function containerHolds(query: string, viewport: Viewport): boolean {
  const minWidth = /\(\s*min-width\s*:\s*([\d.]+)px\s*\)/.exec(query);
  if (minWidth === null) return false;
  const holds = viewport.listWidth >= parseFloat(minWidth[1] as string);
  // The negation sits after the container name — `tasklist (not
  // (min-width: 620px))` — not at the query's start, so anchor on the
  // `not (` rather than the string's head.
  return /\bnot\s*\(/.test(query) ? !holds : holds;
}

/** Every rule naming `selector` that applies at `viewport`. */
function rulesFor(selector: string, viewport: Viewport): Rule[] {
  return rules.filter(
    (rule) =>
      rule.selectors.includes(selector) &&
      rule.conditions.every((condition) => queryHolds(condition, viewport)) &&
      rule.containers.every((container) => containerHolds(container, viewport)),
  );
}

/** True when `selector` is a real descendant of `.<parentClass>` — via a
 * space, a `>` combinator, or a `:has(...)`/pseudo chained straight onto
 * it — not just another class that happens to share the same text
 * (`.main-header-foo` must not count as scoped to `.main-header`). */
function isDescendantOf(selector: string, parentClass: string): boolean {
  const prefix = `.${parentClass}`;
  if (!selector.startsWith(prefix)) return false;
  const rest = selector.slice(prefix.length);
  return rest.startsWith(" ") || rest.startsWith(">") || rest.startsWith(":");
}

/** True when `selector` is a bare tag — `button`, `select`, `input`,
 * `textarea` or `a` — optionally itself qualified by classes
 * (`button.folder-disclosure`), as the *last* simple selector in a
 * descendant chain. Filters out headings and labels wrapping a real
 * control, which surface separately through their own selector. */
function tailIsControlTag(selector: string): boolean {
  const tail = selector.split(/[\s>]+/).pop() ?? "";
  return /^(button|select|input|textarea|a)(\.[\w-]+)*(:[\w-]+(\([^)]*\))?)*$/.test(tail);
}

/** Containers, headings and wrapper spans that share a family prefix with
 * real controls but aren't themselves tappable — the modal panel, its
 * header row, the filter menu's own toggle-content selector and so on.
 * Kept small and type-based (container/heading/wrapper), not one entry per
 * control, so a *new* control under these prefixes is covered without
 * touching this list — only a new non-interactive container would need
 * adding here, exactly as the production `@media (hover: none), (pointer:
 * coarse)` block below is hand-maintained one touch-surface at a time. */
const NON_INTERACTIVE_EXACT = new Set([
  ".modal",
  ".modal:focus",
  ".modal-backdrop",
  // The Quick-Add panel, capped to the viewport around its scrolling body (#542).
  ".modal:has(> .quick-add-dialog)",
  ".modal-header",
  ".modal-header h2",
  ".modal-header > .icon-button-wrap",
  ".view-menu",
  ".view-menu-popover",
  ".view-menu-popover label",
  ".view-menu-filters",
  ".view-menu-filters legend",
  ".view-menu-count",
]);

/** The main header renders a couple of its own controls (breadcrumb, view
 * toggle, completed toggle) as top-level, unscoped classnames rather than
 * under a `.main-header-` prefix or a `.main-header X` descendant selector
 * — so, unlike Modal (`.modal-*`) and the View menu (`.view-menu-*`),
 * they can't be discovered generically from the CSS text alone and are
 * listed by hand, the same way the production touch-target block below
 * enumerates its own concrete selectors rather than deriving containment. */
const MAIN_HEADER_ANCHORS = [".view-toggle", ".completed-toggle", ".breadcrumb-folder"];

/** Every selector on the three surfaces #286 calls out — main header,
 * filter row (`.view-controls`, plus its own `.view-menu-*`
 * children), and any Modal — that denotes a real interactive control. */
/** A state pseudo (`:hover`, `:focus`…) tacked onto an already-counted base
 * selector names the same control, not a second one — skip it so the
 * offender list reports one entry per control, not one per rule. */
const STATE_PSEUDO = /(:(hover|focus|focus-visible|active|disabled)(\([^)]*\))?|\.is-filtered)$/;

function mobileSurfaceControls(): string[] {
  const found = new Set<string>();
  for (const rule of rules) {
    for (const selector of rule.selectors) {
      if (NON_INTERACTIVE_EXACT.has(selector) || STATE_PSEUDO.test(selector)) continue;

      const isModalFamily = /^\.modal(?:[.\-:]|$)/.test(selector);
      const isViewMenuFamily = /^\.view-menu(?:[.\-:]|$)/.test(selector);
      const isAnchor = MAIN_HEADER_ANCHORS.includes(selector);
      if (isModalFamily || isViewMenuFamily || isAnchor) {
        found.add(selector);
        continue;
      }

      const isHeaderDescendant = isDescendantOf(selector, "main-header");
      const isViewControlsDescendant = isDescendantOf(selector, "view-controls");
      const isFilterChipDescendant = isDescendantOf(selector, "filter-chip");
      if (
        (isHeaderDescendant || isViewControlsDescendant || isFilterChipDescendant) &&
        tailIsControlTag(selector)
      ) {
        found.add(selector);
      }
    }
  }
  return [...found];
}

/** The largest declared `height`/`min-height` for `selector` across every
 * rule that applies at `viewport` — so a mobile-only override is picked up
 * at phone width and *not* at desktop width, which is what lets the same
 * helper prove both "sized on a phone" and "desktop untouched". Falls back
 * to `width`/`min-width` for controls sized as a square via width alone.
 * `null` means no size was declared for this selector at this viewport. */
function declaredSize(selector: string, viewport: Viewport = PHONE): number | null {
  const heights: number[] = [];
  const widths: number[] = [];
  for (const rule of rulesFor(selector, viewport)) {
    const body = rule.declBody.replace(/\/\*[\s\S]*?\*\//g, "");
    const declRe = /\b(min-height|height|min-width|width)\s*:\s*([^;]+);/g;
    let d: RegExpExecArray | null;
    while ((d = declRe.exec(body)) !== null) {
      const property = d[1] as string;
      const px = resolvePx(d[2] as string);
      if (px === null) continue;
      if (property === "height" || property === "min-height") heights.push(px);
      else widths.push(px);
    }
  }
  if (heights.length > 0) return Math.max(...heights);
  if (widths.length > 0) return Math.max(...widths);
  return null;
}

function lineOf(selector: string): number {
  const rule = rules.find((r) => r.selectors.includes(selector));
  if (rule === undefined) return -1;
  return css.slice(0, rule.index).split("\n").length;
}

interface Offender {
  selector: string;
  size: number | null;
  line: number;
}

function findOffenders(selectors: string[]): Offender[] {
  return selectors
    .map((selector) => ({ selector, size: declaredSize(selector), line: lineOf(selector) }))
    .filter((entry) => entry.size === null || entry.size < TAP_TARGET)
    .sort((a, b) => a.line - b.line);
}

function offenderMessage(where: string, offenders: Offender[]): string {
  const lines = offenders.map(
    (o) =>
      `  ${o.selector} (src/index.css:${o.line}) — ${o.size === null ? "no size declared" : `${o.size}px`}`,
  );
  return [
    `${offenders.length} control(s) on ${where} fall under the ${TAP_TARGET}px tap-target floor on mobile:`,
    ...lines,
  ].join("\n");
}

/** The declarations for `selector` that apply at `viewport`, comments
 * stripped and concatenated — so a rule can be asserted against without
 * this test needing to know which media query it was written in, while
 * still distinguishing phone from desktop. */
function declarationsFor(selector: string, viewport: Viewport = PHONE): string {
  return rulesFor(selector, viewport)
    .map((rule) => rule.declBody.replace(/\/\*[\s\S]*?\*\//g, ""))
    .join("\n");
}

/** The last declared value of `property` for `selector` at `viewport` —
 * later rules win, which is close enough to the cascade for the
 * single-specificity selectors asserted here. */
function declaredValue(
  selector: string,
  property: string,
  viewport: Viewport = PHONE,
): string | null {
  const matches = [
    ...declarationsFor(selector, viewport).matchAll(
      new RegExp(String.raw`\b${property}\s*:\s*([^;]+);`, "g"),
    ),
  ];
  const last = matches[matches.length - 1];
  return last === undefined ? null : (last[1] as string).trim();
}

describe("tap-target floor on mobile task-listing surfaces (issue #286)", () => {
  // Unskipped by #289, which sizes the main header and filter row at the
  // mobile breakpoint; #288 took the Modal/Quick-Add half (asserted green below).
  it("meets the 44px floor for controls on the main header, filter row and Modal", () => {
    const offenders = findOffenders(mobileSurfaceControls());
    expect(offenders, offenderMessage("the main header, filter row or a Modal", offenders)).toEqual(
      [],
    );
  });

  /** The Task title is the primary action on every row but lives outside
   * `mobileSurfaceControls` — it is a `.tasks` descendant, not a header /
   * filter-row / Modal control (issue #289). Named fixed, like the
   * Quick-Add list below: deriving the corpus from the CSS would let
   * deleting the sizing empty the offender list and pass. */
  it("meets the 44px floor for the Task title on a phone", () => {
    const offenders = findOffenders([".task-title"]);
    expect(offenders, offenderMessage("the task row", offenders)).toEqual([]);
  });

  /** Everything #289 sizes: the harvested header/filter/Modal corpus plus
   * the fixed title. One list so the fine-pointer, desktop and type-size
   * tests below can't drift apart about what "these controls" means. */
  function sizedCorpus(): string[] {
    return [...mobileSurfaceControls(), ".task-title"];
  }

  /** AC: "Rules key off the mobile breakpoint, so touch-capable devices
   * reporting `pointer: fine` are covered". The same corpus, asked about a
   * phone-width viewport with a fine pointer — anything sized only under a
   * coarse query fails here. */
  it("holds at phone width even when the pointer reports fine", () => {
    const offenders = sizedCorpus()
      .map((selector) => ({
        selector,
        size: declaredSize(selector, PHONE_FINE_POINTER),
        line: lineOf(selector),
      }))
      .filter((entry) => entry.size === null || entry.size < TAP_TARGET)
      .sort((a, b) => a.line - b.line);
    expect(offenders, offenderMessage("a fine-pointer phone-width viewport", offenders)).toEqual(
      [],
    );
  });

  /** AC: "Desktop layout and sizing are unchanged" and "Row density stays
   * usable". None of the #289 sizing may reach a desktop viewport, and the
   * rows the title claims must keep their desktop heights. */
  it("leaves the header, filter row and task rows at their desktop size", () => {
    const sized = sizedCorpus().filter((selector) => {
      const size = declaredSize(selector, DESKTOP);
      return size !== null && size >= TAP_TARGET;
    });
    expect(
      sized,
      "these controls are sized to the touch floor on desktop too — the rule is not gated",
    ).toEqual([]);
    expect(declaredValue(".tasks li.task-row", "height", DESKTOP)).toBe("var(--task-row-height)");
    expect(declaredValue(".tasks li.task-row", "min-height", DESKTOP)).toBe(
      "var(--task-row-height)",
    );
    expect(declaredValue(".tasks li", "min-height", DESKTOP)).toBe("var(--row-height)");
  });

  /** AC: "Hit areas grow; glyph and type sizes are unchanged". The #289
   * rules may set heights and padding, never a type size — checked as
   * `font-size` only, since no icon size is declared in these rules at
   * all (every glyph here inherits its size from the base rule). */
  it("grows hit areas without touching type sizes", () => {
    const sized = new Set(sizedCorpus());
    const phoneRules = rules.filter(
      (rule) =>
        // The rule has to reach a phone at all — through the mobile
        // breakpoint, a coarse query, or the tasklist-container
        // complement the title sizing is scoped to.
        (rule.conditions.length > 0 || rule.containers.length > 0) &&
        rule.conditions.every((condition) => queryHolds(condition, PHONE_FINE_POINTER)) &&
        rule.containers.every((container) => containerHolds(container, PHONE_FINE_POINTER)) &&
        rule.selectors.some((selector) => sized.has(selector)),
    );
    const violations = phoneRules.flatMap((rule) =>
      [...rule.declBody.matchAll(/\b(font-size)\s*:\s*([^;]+);/g)].map(
        (match) => `${rule.selectors.join(", ")} sets ${match[1]}: ${match[2]?.trim()}`,
      ),
    );
    expect(violations, "the touch sizing changes type size — hit area only").toEqual([]);
  });

  /** AC: "No horizontal overflow introduced at any supported mobile
   * width". The #289 rules must not widen anything sideways: every width
   * they declare has to already exist at desktop, and the rules themselves
   * must shrink-wrap or truncate rather than push the row wider. */
  it("introduces no new widths at mobile widths", () => {
    const sized = new Set(sizedCorpus());
    const phoneRules = rules.filter(
      (rule) =>
        rule.conditions.some((condition) => queryHolds(condition, PHONE_FINE_POINTER)) &&
        rule.selectors.some((selector) => sized.has(selector)),
    );
    const newWidths = phoneRules.flatMap((rule) =>
      [...rule.declBody.matchAll(/\b(min-width|width|max-width)\s*:\s*([^;]+);/g)]
        .map((match) => ({ property: match[1] as string, value: (match[2] as string).trim() }))
        .filter(
          ({ value }) =>
            !/^(0|auto|min-content|max-content|fit-content|100%|none)$/.test(value) &&
            // Padding-box growth a chip already absorbs through its own
            // `min-height` pairing, or a scroll cap — neither pushes
            // content sideways.
            value !== "var(--tap-target)" &&
            value !== "100%",
        )
        .map(({ property, value }) => `${rule.selectors.join(", ")} sets ${property}: ${value}`),
    );
    expect(newWidths, "a touch-sizing rule declares a new width — overflow risk").toEqual([]);
  });

  /** The grid band keeps its desktop sizing: the title and its label
   * padding stop at the row-grid's own query, so a 44px title never bleeds
   * into neighbouring rows — while the header/filter controls above the
   * list keep the floor (the ticked ACs still hold there). */
  it("leaves the fixed grid band's rows alone", () => {
    expect(declaredSize(".task-title", GRID_BAND)).toBeNull();
    expect(declaredValue(".tasks label", "padding", GRID_BAND)).toBeNull();
    for (const selector of [
      ".view-toggle",
      ".completed-toggle",
      ".view-controls select",
      ".view-menu-button",
    ]) {
      const size = declaredSize(selector, GRID_BAND);
      expect(size, `${selector} loses the floor in the grid band`).toBeGreaterThanOrEqual(
        TAP_TARGET,
      );
    }
  });
});

/** Every control the Quick-Add dialog actually renders (issue #288), named
 * as the selector that has to size it, with the element it is.
 *
 * Deliberately a fixed list read off QuickAddDialog.tsx / DateFieldset.tsx /
 * TokenInput.tsx / Modal.tsx rather than harvested from the stylesheet the
 * way `mobileSurfaceControls` is: a corpus derived from the CSS shrinks when
 * the CSS is deleted, so dropping the sizing rule would empty the offender
 * list and pass. The whole point of this guard is that removing the sizing
 * fails, so the list of what must be sized cannot come from the sizing. */
const QUICK_ADD_CONTROLS: { selector: string; what: string }[] = [
  { selector: ".modal-close", what: "the dialog's Close control" },
  {
    selector: '.quick-add-dialog input:not([type="checkbox"])',
    what: "the title / New tag / date / time fields",
  },
  { selector: ".quick-add-dialog select", what: "the List and Priority selects" },
  {
    selector: ".quick-add-dialog .date-actions button",
    what: "the Today / Tomorrow / Next Week / Clear date shortcuts",
  },
  {
    selector: ".quick-add-dialog-actions button",
    what: "the Cancel / Add task pair and Discard draft (#541)",
  },
  {
    selector: ".quick-add-dialog .quick-add-assist-chips button",
    what: "the Assist recurrence / reminder chips' remove buttons",
  },
  {
    selector: ".quick-add-dialog .quick-add-details-toggle",
    what: "the Details disclosure toggle (#540)",
  },
  {
    selector: ".quick-add-dialog .quick-add-summary button",
    what: "the collapsed summary's List / Priority / date / Tag chip remove buttons (#540)",
  },
  {
    selector: ".quick-add-dialog .quick-add-save-error button",
    what: "the Retry button beside a failed save's message (#544)",
  },
  {
    selector: ".quick-add-dialog .token-input-dropdown li",
    what: "the token suggestion dropdown's rows",
  },
];

describe("Quick-Add dialog is operable on touch (issue #288)", () => {
  it("meets the 44px floor for every control in the dialog", () => {
    const offenders = findOffenders(QUICK_ADD_CONTROLS.map((control) => control.selector));
    const named = offenders.map((offender) => {
      const control = QUICK_ADD_CONTROLS.find((c) => c.selector === offender.selector);
      return { ...offender, selector: `${offender.selector} — ${control?.what ?? "?"}` };
    });
    expect(named, offenderMessage("the Quick-Add dialog", named)).toEqual([]);
  });

  /** AC: "Desktop layout and sizing are unchanged". The sizing above must be
   * gated so that none of it reaches a desktop with a mouse — the same
   * helper, asked about `DESKTOP`, sees only the rules that apply there. */
  it("leaves the dialog's controls at their desktop size", () => {
    const grown = QUICK_ADD_CONTROLS.filter((control) => {
      const size = declaredSize(control.selector, DESKTOP);
      return size !== null && size >= TAP_TARGET;
    });
    expect(
      grown.map((control) => control.selector),
      "these controls are sized to the touch floor on desktop too — the rule is not gated",
    ).toEqual([]);
  });

  /** The established convention (#168, and the `.tasks label` rule): the hit
   * area grows through the wrapping label's padding, the visible box does
   * not. Asserted as "padding that reaches the floor" plus "no rule anywhere
   * grows a checkbox past 18px", so growing the box instead fails here. */
  it("grows a checkbox's hit area through its label, not the box", () => {
    const selector = '.quick-add-dialog label:has(> input[type="checkbox"])';
    const padding = declaredValue(selector, "padding");
    expect(padding, "no padding declared on the checkbox label").not.toBeNull();
    const px = resolvePx(padding as string);
    expect(px, `checkbox label padding must resolve to px, got \`${padding}\``).not.toBeNull();
    // Box (18px) + padding on both sides must clear the floor.
    expect(18 + (px as number) * 2).toBeGreaterThanOrEqual(TAP_TARGET);

    // Any rule that sizes a checkbox — base or override — keeps the 18px box.
    const boxes = rules
      .filter((rule) => rule.selectors.some((s) => s.includes('input[type="checkbox"]')))
      .flatMap((rule) => [...rule.declBody.matchAll(/\b(?:min-)?(?:width|height)\s*:\s*([^;]+);/g)])
      .map((match) => resolvePx(match[1] as string))
      .filter((size): size is number => size !== null);
    expect(Math.max(...boxes), "a rule grows the visible checkbox past 18px").toBeLessThanOrEqual(
      18,
    );
  });

  /** Roughly 3px apart at the same height, submit beside Cancel, is a
   * coin-flip between filing the Task and discarding it. Pushed to opposite
   * ends of the row, the dialog's whole width sits between them. */
  it("separates the commit action from Cancel", () => {
    expect(declaredValue(".quick-add-dialog-actions", "justify-content")).toBe("space-between");
    // Desktop keeps them grouped at the trailing edge.
    expect(declaredValue(".quick-add-dialog-actions", "justify-content", DESKTOP)).toBe("flex-end");
  });

  /** Sizing the controls makes the dialog taller than a short viewport, and
   * `.modal` had no scroll of its own: the commit action fell off the bottom.
   * The panel caps its height against the backdrop and scrolls within it. */
  it("scrolls the Modal panel when its content outgrows the viewport", () => {
    const cap = declaredValue(".modal", "max-height");
    expect(cap, "the Modal panel declares no height cap").not.toBeNull();
    expect(declaredValue(".modal", "overflow-y"), "the Modal panel does not scroll").toBe("auto");
    // The backdrop it caps against must be the viewport-sized, scrollable
    // box `max-height: 100%` resolves against, or the cap means nothing.
    expect(declaredValue(".modal-backdrop", "position")).toBe("fixed");
    expect(declaredValue(".modal-backdrop", "inset")).toBe("0");
    expect(declaredValue(".modal-backdrop", "overflow-y")).toBe("auto");
    // Desktop never capped or scrolled the panel, and must not start: every
    // other Modal keeps its natural height there. Quick-Add alone caps its
    // panel at every width (#542, below), through its own scoped selector.
    expect(declaredValue(".modal", "max-height", DESKTOP)).toBeNull();
    expect(declaredValue(".modal", "overflow-y", DESKTOP)).toBeNull();
  });
});

/** Exactly `property`, not a longhand ending in it: `flex` must not match
 * `inline-flex`'s neighbours or `bottom` `padding-bottom`, which
 * `declaredValue`'s `\b` would. */
function exactValue(selector: string, property: string, viewport: Viewport): string | null {
  const matches = [
    ...declarationsFor(selector, viewport).matchAll(
      new RegExp(String.raw`(?:^|[;{\s])${property}\s*:\s*([^;]+);`, "g"),
    ),
  ];
  const last = matches[matches.length - 1];
  return last === undefined ? null : (last[1] as string).trim();
}

/** Reachable Save (#542). With Details open the form outgrew a phone (the
 * panel scrolled) and a short desktop (the backdrop scrolled), and "Add task"
 * sat at the far end of that scroll: off screen until every detail had been
 * scrolled past, and a pointer aimed at it missed. Now the Quick-Add panel is
 * capped to the viewport at every width and only its body scrolls; the action
 * footer sits outside that scroller, so it is always on screen and a focused
 * detail can never scroll in behind it (WCAG 2.4.11). A sticky footer was
 * tried first and dropped: browsers stick it inside the scroller's padding,
 * which left a strip of details showing below "Add task". jsdom has no
 * layout, so as above this reads the CSS source; the browser pass on #542 is
 * where the reachability itself was seen. */
describe("Quick-Add keeps Save in reach at short and narrow viewports (issue #542)", () => {
  const PANEL = ".modal:has(> .quick-add-dialog)";
  const FORM = ".quick-add-dialog";
  const BODY = ".quick-add-body";
  const FOOTER = ".quick-add-dialog-actions";

  it("caps the Quick-Add panel to the viewport on phones and desktops", () => {
    for (const viewport of [PHONE, DESKTOP]) {
      expect(exactValue(PANEL, "max-height", viewport)).toBe("100%");
      expect(exactValue(PANEL, "display", viewport)).toBe("flex");
      expect(exactValue(PANEL, "flex-direction", viewport)).toBe("column");
      // The form is a flex item of the panel: without this it refuses to
      // shrink below its content and the cap pushes the footer out again.
      expect(exactValue(FORM, "min-height", viewport)).toBe("0");
    }
  });

  it("scrolls the body and keeps the action footer out of the scroll", () => {
    for (const viewport of [PHONE, DESKTOP]) {
      expect(exactValue(BODY, "overflow-y", viewport)).toBe("auto");
      expect(exactValue(BODY, "min-height", viewport)).toBe("0");
      // The footer never shrinks, and never leaves the dialog for the
      // viewport ("do not pin controls over the mobile tab bar").
      expect(exactValue(FOOTER, "flex", viewport)).toBe("none");
      expect(exactValue(FOOTER, "position", viewport)).toBeNull();
    }
  });

  /** A scroller clips its overflow on both axes, and the 3px focus ring is a
   * box-shadow outside the control: the full-width title and selects would
   * lose its sides. The body gives it room inside and takes the room back
   * outside, so the layout doesn't move. */
  it("leaves room inside the scrolling body for the 3px focus ring", () => {
    expect(tokens.get("--focus-ring")).toMatch(/\b3px\b/);
    const padding = exactValue(BODY, "padding", DESKTOP);
    expect(padding, "the scrolling body declares no padding").not.toBeNull();
    expect(resolvePx(padding as string) ?? 0).toBeGreaterThanOrEqual(3);
    expect(exactValue(BODY, "margin", DESKTOP)).toBe(`calc(-1 * ${padding as string})`);
  });

  it("pads the phone footer clear of the home indicator", () => {
    expect(exactValue(FOOTER, "padding-bottom", PHONE) ?? "").toContain(
      "env(safe-area-inset-bottom",
    );
  });
});

/** The tab bar and its More sheet (#462). A fixed list for the same reason
 * as QUICK_ADD_CONTROLS: deleting the sizing must fail the guard. */
const TAB_BAR_CONTROLS = [".mobile-tab-item", ".mobile-tab-quick-add", ".more-sheet-row"];

describe("tab bar and More sheet are operable on touch (issue #462)", () => {
  it("meets the 44px floor for every tab and every More row", () => {
    const offenders = findOffenders(TAB_BAR_CONTROLS);
    expect(offenders, offenderMessage("the tab bar / More sheet", offenders)).toEqual([]);
  });
});

describe("phone Today rows stay compact (issue #466)", () => {
  it("collapses the hidden row actions in height too, so they never stretch the row", () => {
    expect(declaredValue(".tasks li.task-row .row-actions", "height")).toBe("0");
  });

  it("drops the Schedule time and duration tracks on the phone", () => {
    expect(declaredValue(".tasks li.task-row > .task-row-time", "display")).toBe("none");
    expect(declaredValue(".tasks li.task-row > .task-row-duration", "display")).toBe("none");
    expect(declaredValue(".tasks li.task-row > .task-row-time", "display", DESKTOP)).toBeNull();
  });
});

describe("Today Habit chip strip is operable on touch (issue #461)", () => {
  it("meets the 44px floor for every chip", () => {
    const offenders = findOffenders([".habit-chip"]);
    expect(offenders, offenderMessage("the Habit chip strip", offenders)).toEqual([]);
  });

  it("scrolls sideways inside the strip, never the page", () => {
    expect(declaredValue(".today-habit-strip", "overflow-x")).toBe("auto");
    expect(declaredValue(".today-habit-strip", "flex-wrap")).toBe("nowrap");
    expect(declaredValue(".today-habit-strip", "display", DESKTOP)).toBe("none");
  });

  // #466: the chip strip once shared `.habit-strip` with the Habits card's
  // recent-days heat strip, and its desktop `display: none` hid that strip.
  it("never hides the Habits card heat strip", () => {
    expect(declaredValue(".habit-strip", "display", DESKTOP)).not.toBe("none");
    expect(declaredValue(".habit-strip", "display")).not.toBe("none");
  });
});

/** The Task detail bottom sheet (#456). Fixed list so deleting the sizing fails. */
const TASK_SHEET_CONTROLS = [
  ".task-detail-header > button",
  ".task-detail-footer .overflow-menu-trigger",
  ".task-detail-footer .btn-focus",
  ".reminder-add",
  ".tags-row-chip-remove",
  ".property-row-trigger",
  ".property-option",
];

describe("Task detail sheet is operable on touch (issue #456)", () => {
  it("meets the 44px floor for the sheet's controls", () => {
    const offenders = findOffenders(TASK_SHEET_CONTROLS);
    expect(offenders, offenderMessage("the Task detail sheet", offenders)).toEqual([]);
  });
});

/** The Now panel, its shortlist and timer-free work (#547–#555). Fixed list so
 * deleting the sizing fails the guard. */
const NOW_CONTROLS = [".now-panel button", ".now-step"];

describe("Now panel is operable on touch (issue #555)", () => {
  it("meets the 44px floor for every Now, shortlist and timer-free control", () => {
    const offenders = findOffenders(NOW_CONTROLS);
    expect(offenders, offenderMessage("the Now panel", offenders)).toEqual([]);
  });

  it("leaves the Now controls at their desktop size", () => {
    expect(declaredSize(".now-panel button", DESKTOP)).toBeNull();
  });

  it("makes Start 5 min full width across the whole mobile breakpoint", () => {
    expect(declaredValue(".now-start", "flex")).toBe("1 0 100%");
    expect(declaredValue(".now-start", "flex", GRID_BAND)).toBe("1 0 100%");
    expect(declaredValue(".now-start", "flex", DESKTOP)).toBeNull();
  });

  it("stacks shortlist row actions instead of scrolling the page", () => {
    expect(declaredValue(".now-shortlist-row", "flex-wrap")).toBe("wrap");
    expect(declaredValue(".now-shortlist-actions", "flex-wrap")).toBe("wrap");
  });
});

/** ADHD Phase 3 surfaces (#557–#568), checked by #569. Fixed list so deleting
 * the sizing fails the guard. The Calendar's resize handles are left out on
 * purpose: they sit on a block edge and a 44px handle would cover a short
 * block; the touch path is the block's Task detail form, sized here. */
const PHASE3_CONTROLS = [
  ".planned-work-form input",
  ".settings-field select",
  ".missed-reminder-task",
  ".missed-reminder-dismiss",
  ".quiet-hours-deferred-task",
  ".delivered-reminder-dismiss",
  ".habit-pause-actions button",
  ".habit-pause-form input",
];

describe("ADHD Phase 3 controls on a phone (issue #569)", () => {
  it("meets the 44px floor for plan, reminder, quiet hours and pause controls", () => {
    const offenders = findOffenders(PHASE3_CONTROLS);
    expect(offenders, offenderMessage("Phase 3 surfaces", offenders)).toEqual([]);
  });

  it("grows the settings checkboxes' hit area through their label", () => {
    const padding = declaredValue(
      '.settings-field label:has(> input[type="checkbox"])',
      "padding-block",
    );
    expect(padding, "no padding declared on the checkbox label").not.toBeNull();
    expect(18 + (resolvePx(padding as string) ?? 0) * 2).toBeGreaterThanOrEqual(TAP_TARGET);
  });

  it("makes Save plan and Remove plan full width", () => {
    expect(declaredValue(".planned-work-actions button", "flex")).toBe("1 1 100%");
    expect(declaredValue(".planned-work-actions button", "flex", DESKTOP)).toBeNull();
  });

  it("stacks the plan's fields inside the 16px gutters", () => {
    expect(declaredValue(".planned-work-fields label", "flex")).toBe("1 1 100%");
    // The Popover sits 4px from the screen edge with 4px of its own padding.
    expect(declaredValue(".planned-work-form", "padding")).toBe("var(--space-2)");
  });

  it("fits pause, skip and weekly-target rows to the visible width of the Habits grid", () => {
    // The grid scrolls sideways on a phone; its detail rows span all eight
    // columns, so without this their buttons sat beyond the visible edge.
    expect(declaredValue(".habits-week-scroll", "container-type", DESKTOP)).toBe("inline-size");
    expect(declaredValue(".habit-detail-cell > *", "position", DESKTOP)).toBe("sticky");
    expect(declaredValue(".habit-detail-cell > *", "max-width", DESKTOP)).toMatch(/cqi/);
  });
});

/** The Habits week grid on a phone. As a table it was a 180px name column
 * plus seven day columns, about 520px wide: on a 390px screen only three
 * days showed and today's cell was cut off at the edge. On a phone each
 * Habit's name takes its own line and the seven days share the width below
 * it, so the whole week fits without scrolling sideways. */
describe("Habits week grid fits a phone", () => {
  it("lays the grid out as one seven-column grid on a phone, a table on desktop", () => {
    expect(declaredValue(".habits-week-grid", "display")).toBe("grid");
    expect(declaredValue(".habits-week-grid", "grid-template-columns")).toMatch(/repeat\(7,/);
    expect(declaredValue(".habits-week-grid", "display", DESKTOP)).toBeNull();
  });

  it("flattens the rows so every day column lines up with its header", () => {
    for (const part of [
      ".habits-week-grid thead",
      ".habits-week-grid tbody",
      ".habits-week-grid tr",
    ]) {
      expect(declaredValue(part, "display"), part).toBe("contents");
    }
  });

  it("gives each Habit's name, and each detail row, a full line of its own", () => {
    expect(declaredValue(".habits-week-grid .habit-row-head", "grid-column")).toBe("1 / -1");
    expect(declaredValue(".habits-week-grid .habit-row-head", "min-width")).toBe("0");
    expect(declaredValue(".habits-week-grid td[colspan]", "grid-column")).toBe("1 / -1");
  });

  it("puts each Habit's name above its recent-days strip, not beside it", () => {
    // Beside it, a 140px name left the strip ~200px: three wrapped rows.
    expect(declaredValue(".habit-long-history-row", "flex-direction")).toBe("column");
    expect(declaredValue(".habit-long-history-row > .habit-name", "width")).toBe("auto");
    expect(declaredValue(".habit-long-history-row", "flex-direction", DESKTOP)).toBeNull();
  });

  it("fits the 21-day strip on one line at 390px", () => {
    // 21 × (12px square + 2 × side padding) must fit the 359px row.
    const padding = declaredValue(
      ".habits-long-history .habit-strip button.heatmap-day",
      "padding-inline",
    );
    expect(padding).not.toBeNull();
    expect(21 * (12 + 2 * (resolvePx(padding as string) ?? 99))).toBeLessThanOrEqual(359);
  });

  it("rings today's strip square, not the padded touch area around it", () => {
    // On touch the square is padded out to 44px; an inset box-shadow on the
    // button drew a tall empty box over the whole hit area.
    expect(declaredValue(".habit-strip button.heatmap-day.today", "box-shadow")).toBe("none");
    const ring = declarationsFor(".habit-strip button.heatmap-day.today::after");
    expect(ring).toMatch(/box-shadow:\s*inset/);
    expect(ring).toMatch(/inset:\s*calc\(\(var\(--tap-target\) - 12px\) \/ 2\) var\(--space-1\)/);
  });

  it("keeps the day cells at the 44px floor", () => {
    const offenders = findOffenders([".habits-week-grid .habit-cell"]);
    expect(offenders, offenderMessage("the Habits week grid", offenders)).toEqual([]);
  });
});

describe("Assistant composer meets the phone floor (issue #574)", () => {
  it("sizes the text input that hosts the brain dump at 44px on a phone only", () => {
    expect(declaredValue(".assistant-composer input", "min-height", PHONE)).toBe(
      "var(--tap-target)",
    );
    expect(declaredValue(".assistant-composer input", "min-height", DESKTOP)).toBeNull();
  });
});

describe("list view and Focus meet the phone floor (issue #637)", () => {
  it("sizes the Quick-Add token input at 44px on a phone only", () => {
    expect(declaredValue(".token-input input", "min-height", PHONE)).toBe("var(--tap-target)");
    expect(declaredValue(".token-input input", "min-height", DESKTOP)).toBeNull();
  });

  it("sizes Add Section at 44px on a phone only", () => {
    expect(declaredValue(".add-section", "min-height", PHONE)).toBe("var(--tap-target)");
    expect(declaredValue(".add-section", "min-height", DESKTOP)).toBeNull();
  });

  it("sizes the Focus Statistics link at 44px on a phone only", () => {
    expect(declaredValue(".focus-stats-link", "min-height", PHONE)).toBe("var(--tap-target)");
    expect(declaredValue(".focus-stats-link", "min-height", DESKTOP)).toBeNull();
  });
});

describe("list view does not scroll sideways at 200% zoom (issue #636)", () => {
  // 195px wide: the four nowrap sigil hints were a non-shrinking flex item 215px
  // wide, pushing `main` to a 215px scroll width.
  it("lets the Quick-Add sigil hints wrap and shrink inside the token input", () => {
    expect(declaredValue(".quick-add-sigil-hints", "flex-wrap", DESKTOP)).toBe("wrap");
    expect(declaredValue(".quick-add-sigil-hints", "min-width", DESKTOP)).toBe("0");
    expect(declaredValue(".quick-add-sigil-hints", "flex-shrink", DESKTOP)).not.toBe("0");
  });

  // On touch the Section's two 44px row actions are always visible: 181px in a
  // 163px header. The header wraps them below the name instead of overflowing.
  it("lets a Section header wrap its name and always-visible actions", () => {
    expect(declaredValue(".group-header", "flex-wrap", DESKTOP)).toBe("wrap");
    expect(declaredValue(".group-header h2", "min-width", DESKTOP)).toBe("0");
    expect(declaredValue(".group-header h2", "overflow-wrap", DESKTOP)).toBe("anywhere");
  });
});

describe("Focus does not scroll sideways at 200% zoom (issue #639)", () => {
  // 195px wide: `main` leaves 163px, the stage's padding and border leave 113px, and
  // the fixed 220px dial plus the nowrap break-settings label pushed `main` to 208px.
  it("lets the dial shrink to the stage and stay square", () => {
    expect(declaredValue(".focus-dial.has-ring", "width", DESKTOP)).toBe("min(220px, 100%)");
    expect(declaredValue(".focus-dial.has-ring", "aspect-ratio", DESKTOP)).toBe("1");
    expect(declaredValue(".focus-dial.has-ring", "height", DESKTOP)).not.toBe("220px");
  });

  it("lets the break-settings label wrap inside the stage, keeping the 44px floor", () => {
    const sel = "button.btn-quiet.focus-break-settings";
    expect(declaredValue(sel, "white-space", DESKTOP)).toBe("normal");
    expect(declaredValue(sel, "max-width", DESKTOP)).toBe("100%");
    expect(declaredValue(sel, "height", DESKTOP)).toBe("auto");
  });

  it("gives the stage a tighter inset on a phone only, and never animates the timer", () => {
    expect(declaredValue(".focus-stage", "padding", PHONE)).toBe("var(--space-6) var(--space-3)");
    expect(declaredValue(".focus-stage", "padding", DESKTOP)).toBe("var(--space-8) var(--space-6)");
    for (const sel of [".focus-dial.has-ring", ".focus-clock", ".focus-dial-ring"]) {
      expect(declarationsFor(sel, DESKTOP)).not.toMatch(/transition|animation/);
    }
  });
});

describe("Calendar resize handles show keyboard focus (issue #569)", () => {
  it("draws the 3px focus ring, not only the faint grip", () => {
    expect(declaredValue(".resize-handle:focus-visible", "box-shadow", DESKTOP)).toBe(
      "var(--focus-ring)",
    );
  });

  it("gives the planned block's title button a focus ring too", () => {
    expect(declaredValue(".block-title-button:focus-visible", "box-shadow", DESKTOP)).toBe(
      "var(--focus-ring)",
    );
  });
});
