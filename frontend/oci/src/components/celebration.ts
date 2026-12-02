const SPARKS = 10;
/** Longer than the CSS burst, so the node outlives its animation. */
const LIFETIME_MS = 700;

/** A small firework from the centre of `origin`: the moment a tap completes
 * a Habit's day. Decorative and pointer-transparent; it removes itself, and
 * does nothing for anyone who asked for reduced motion. */
export function celebrate(origin: Element): void {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const rect = origin.getBoundingClientRect();
  const burst = document.createElement("span");
  burst.className = "celebration";
  burst.setAttribute("aria-hidden", "true");
  burst.style.left = `${rect.left + rect.width / 2}px`;
  burst.style.top = `${rect.top + rect.height / 2}px`;
  burst.style.setProperty("--celebration-reach", `${Math.max(rect.width, rect.height) / 2 + 14}px`);
  for (let i = 0; i < SPARKS; i++) {
    const spark = document.createElement("span");
    spark.className = "celebration-spark";
    spark.style.setProperty("--celebration-angle", `${(360 / SPARKS) * i}deg`);
    burst.append(spark);
  }
  document.body.append(burst);
  window.setTimeout(() => burst.remove(), LIFETIME_MS);
}
