/** Restrict `value` to the inclusive range [min, max]. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(min, Math.max(max, value));
}
