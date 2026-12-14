// Shoe sizes as the task builder's size picker reads and writes them. In the
// file, several sizes are joined with "&", e.g. "9&9.5&10".

/** The sizes the picker offers: 3.5 to 13 with halves, then 14 to 18 without. */
export const COMMON_SIZES: readonly string[] = [
  ...Array.from({ length: 20 }, (_, i) => String(3.5 + i / 2)),
  ...["14", "15", "16", "17", "18"],
];

/** The value when no size is picked or typed. */
export const DEFAULT_SIZE = "random";

/**
 * The sizes in a value, in its order; [] if it's empty. Null if it isn't a
 * plain list of different numeric sizes ("random", "S&M", "9&&10"), which only
 * the custom text box can show exactly.
 */
export function splitSizes(value: string): string[] | null {
  if (value === "") return [];
  const sizes = value.split("&");
  if (!sizes.every((s) => /^[1-9]\d?(\.5)?$/.test(s))) return null;
  return new Set(sizes).size === sizes.length ? sizes : null;
}

export const joinSizes = (sizes: readonly string[]) => sizes.join("&");

/** Removes a size, or adds it before the first bigger one; the others keep their order. */
export function toggleSize(sizes: readonly string[], size: string): string[] {
  if (sizes.includes(size)) return sizes.filter((s) => s !== size);
  const at = sizes.findIndex((s) => Number(s) > Number(size));
  return at < 0 ? [...sizes, size] : [...sizes.slice(0, at), size, ...sizes.slice(at)];
}

/** The common sizes plus any others already picked (e.g. 13.5 from a file), smallest first. */
export function sizeOptions(picked: readonly string[]): string[] {
  return [...new Set([...COMMON_SIZES, ...picked])].sort((a, b) => Number(a) - Number(b));
}
