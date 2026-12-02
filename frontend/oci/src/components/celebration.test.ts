import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { celebrate } from "./celebration";

function origin(): HTMLElement {
  const el = document.createElement("button");
  el.getBoundingClientRect = () =>
    ({ left: 10, top: 20, width: 40, height: 30, right: 50, bottom: 50, x: 10, y: 20 }) as DOMRect;
  document.body.append(el);
  return el;
}

const realMatchMedia = window.matchMedia;
function reduceMotion(reduce: boolean): void {
  window.matchMedia = vi.fn().mockReturnValue({ matches: reduce }) as typeof window.matchMedia;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  window.matchMedia = realMatchMedia;
  document.body.innerHTML = "";
});

describe("celebrate", () => {
  it("bursts sparks from the centre of what was tapped, then clears itself", () => {
    reduceMotion(false);
    celebrate(origin());

    const burst = document.querySelector<HTMLElement>(".celebration");
    expect(burst).not.toBeNull();
    expect(burst).toHaveAttribute("aria-hidden", "true");
    expect(burst?.style.left).toBe("30px");
    expect(burst?.style.top).toBe("35px");
    expect(burst?.querySelectorAll(".celebration-spark").length).toBeGreaterThanOrEqual(6);

    vi.advanceTimersByTime(1000);
    expect(document.querySelector(".celebration")).toBeNull();
  });

  it("stays still for anyone who asked for reduced motion", () => {
    reduceMotion(true);
    celebrate(origin());
    expect(document.querySelector(".celebration")).toBeNull();
  });
});
