import { describe, expect, it } from "vitest";
import { COMMON_SIZES, joinSizes, sizeOptions, splitSizes, toggleSize, toggleSizeRange } from "./sizes";

describe("sizes", () => {
  it("offers 3.5 to 18, with no half sizes after 13", () => {
    expect(COMMON_SIZES).toEqual([
      "3.5", "4", "4.5", "5", "5.5", "6", "6.5", "7", "7.5", "8", "8.5", "9", "9.5", "10", "10.5",
      "11", "11.5", "12", "12.5", "13", "14", "15", "16", "17", "18",
    ]);
  });

  it("reads a list of sizes and writes the same text back, in any order", () => {
    for (const v of ["", "9", "9&9.5&10", "10&11&9&8.5", "13&13.5&14", "1", joinSizes(COMMON_SIZES)]) {
      expect(joinSizes(splitSizes(v)!)).toBe(v);
    }
  });

  it("anything else is custom", () => {
    for (const v of ["random", "whole", "S&M", "9&M", "9&&10", "&9", "9&", " 9", "9 & 10", "9.0", "09", "9.25", "9,10", "13&13&14", "100", "0"]) {
      expect(splitSizes(v), v).toBeNull();
    }
  });

  it("toggling adds a size in order and leaves the others where they are", () => {
    expect(toggleSize([], "9")).toEqual(["9"]);
    expect(toggleSize(["4", "9", "10"], "8.5")).toEqual(["4", "8.5", "9", "10"]);
    expect(toggleSize(["9", "10"], "18")).toEqual(["9", "10", "18"]);
    expect(toggleSize(["10", "9", "8.5"], "9")).toEqual(["10", "8.5"]);
  });

  it("lists a picked size that isn't a common one in its place", () => {
    expect(sizeOptions(["13.5", "9"])).toEqual([...COMMON_SIZES.slice(0, 20), "13.5", ...COMMON_SIZES.slice(20)]);
  });

  describe("toggleSizeRange", () => {
    const opts = ["4", "4.5", "5", "5.5", "6"];
    it("ticks the range in either direction, leaving ticked ones alone", () => {
      expect(toggleSizeRange(["5"], opts, "4", "5.5")).toEqual(["4", "4.5", "5", "5.5"]);
      expect(toggleSizeRange(["5"], opts, "6", "4.5")).toEqual(["4.5", "5", "5.5", "6"]);
    });
    it("unticks the range, leaving other sizes alone", () => {
      expect(toggleSizeRange(["4", "5", "6"], opts, "4", "5")).toEqual(["6"]);
      expect(toggleSizeRange(["4", "4.5", "5", "6"], opts, "5", "4")).toEqual(["6"]);
    });
    it("is a plain toggle without a usable anchor", () => {
      expect(toggleSizeRange(["4"], opts, null, "5")).toEqual(["4", "5"]);
      expect(toggleSizeRange(["4"], opts, "9", "4")).toEqual([]);
    });
  });
});
