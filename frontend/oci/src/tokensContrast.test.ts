import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";

import { describe, expect, it } from "vitest";

/** WCAG contrast guard for the light theme's tertiary ink. `--text-tertiary`
 * paints placeholders, meta text and (through `--priority-low`) the Low
 * priority glyph, so it needs 4.5:1 as text and 3:1 as a non-text mark on the
 * surfaces it sits on. jsdom applies no CSS, so this reads tokens.css. */

const tokens = readFileSync(join(resolve(process.cwd(), "src"), "tokens.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

const lightBlock = tokens.slice(0, tokens.indexOf('[data-theme="dark"]') >>> 0 || undefined);
const light = new Map(
  [...lightBlock.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [
    m[1] as string,
    (m[2] as string).trim(),
  ]),
);

/** Follow `var(--x)` aliases to a hex value. */
function resolveColor(name: string): string {
  let value = light.get(name);
  for (let i = 0; i < 8 && value !== undefined; i++) {
    const alias = /^var\((--[\w-]+)\)$/.exec(value);
    if (!alias) break;
    value = light.get(alias[1] as string);
  }
  if (!value || !/^#[0-9a-f]{6}$/i.test(value))
    throw new Error(`${name} does not resolve to a hex colour`);
  return value;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe("light theme contrast", () => {
  it("--text-tertiary reaches 4.5:1 on white and on --surface-sunken", () => {
    const ink = resolveColor("--text-tertiary");
    expect(contrast(ink, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ink, resolveColor("--surface-sunken"))).toBeGreaterThanOrEqual(4.5);
  });

  it("--text-tertiary stays visibly lighter than --text-secondary", () => {
    expect(luminance(resolveColor("--text-tertiary"))).toBeGreaterThan(
      luminance(resolveColor("--text-secondary")),
    );
  });

  it("--priority-low reaches the 3:1 non-text minimum on white and sunken", () => {
    const ink = resolveColor("--priority-low");
    expect(contrast(ink, "#ffffff")).toBeGreaterThanOrEqual(3);
    expect(contrast(ink, resolveColor("--surface-sunken"))).toBeGreaterThanOrEqual(3);
  });
});
