import { describe, expect, it } from "vitest";
import { formatRatio } from "./BreakdownView";

describe("formatRatio", () => {
  it("even", () => {
    expect(formatRatio(50, 50)).toBe("1:1");
    expect(formatRatio(100, 50)).toBe("2:1");
  });
  it("uneven, at most one decimal", () => {
    expect(formatRatio(75, 50)).toBe("1.5:1");
    expect(formatRatio(10, 3)).toBe("3.3:1");
  });
  it("below 1 and near 0", () => {
    expect(formatRatio(25, 50)).toBe("0.5:1");
    expect(formatRatio(1, 1000)).toBe("<0.1:1");
  });
  it("0 tasks", () => expect(formatRatio(0, 5)).toBe("0:1"));
  it("0 or unknown accounts", () => {
    expect(formatRatio(5, 0)).toBe("–");
    expect(formatRatio(5, undefined)).toBe("–");
  });
});
