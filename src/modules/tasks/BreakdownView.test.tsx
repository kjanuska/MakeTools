import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BreakdownView } from "./BreakdownView";
import { BREAKDOWN_FIELDS, type Breakdown } from "./build";

/** A breakdown with the given account groups (value, tasks); other fields empty. */
function bd(groups: [string, number][]): Breakdown {
  const by = Object.fromEntries(
    BREAKDOWN_FIELDS.map((f) => [f, []]),
  ) as unknown as Breakdown["by"];
  by.accountGroup = groups.map(([value, count]) => ({ value, count }));
  return {
    total: groups.reduce((n, [, c]) => n + c, 0),
    unknownRows: 0,
    by,
    profiles: new Map(),
  };
}

const cells = (tr: Element) =>
  [...tr.querySelectorAll("th,td")].map((c) => c.textContent);
const table = () => screen.getByRole("table", { name: "Account Groups" });
const rows = () => [...table().querySelectorAll("tbody tr")].map(cells);
const total = () => {
  const r = table().querySelector("tfoot tr");
  return r ? cells(r) : null;
};
const headers = () => cells(table().querySelector("thead tr")!);

describe("BreakdownView account columns", () => {
  it("shows per-group and total accounts and ratio", () => {
    render(
      <BreakdownView
        b={bd([
          ["a", 100],
          ["b", 50],
        ])}
        accountCounts={
          new Map([
            ["a", 50],
            ["b", 50],
          ])
        }
      />,
    );
    expect(headers().slice(-2)).toEqual(["Accounts", "Tasks : account"]);
    expect(rows().map((r) => r.slice(-2))).toEqual([
      ["50", "2:1"],
      ["50", "1:1"],
    ]);
    expect(total()!.slice(-2)).toEqual(["100", "1.5:1"]);
  });

  it("Total shows – for both when any group's count is unknown", () => {
    render(
      <BreakdownView
        b={bd([
          ["a", 10],
          ["b", 10],
        ])}
        accountCounts={new Map([["a", 5]])}
      />,
    );
    expect(rows().map((r) => r.slice(-2))).toEqual([
      ["5", "2:1"],
      ["–", "–"],
    ]);
    expect(total()!.slice(-2)).toEqual(["–", "–"]);
  });

  it("shows – for every group while counts are still loading (empty map)", () => {
    render(
      <BreakdownView
        b={bd([
          ["a", 10],
          ["b", 10],
        ])}
        accountCounts={new Map()}
      />,
    );
    expect(rows().map((r) => r.slice(-2))).toEqual([
      ["–", "–"],
      ["–", "–"],
    ]);
    expect(total()!.slice(-2)).toEqual(["–", "–"]);
  });

  it("an empty file shows 0 and –", () => {
    render(
      <BreakdownView b={bd([["a", 10]])} accountCounts={new Map([["a", 0]])} />,
    );
    expect(rows()[0].slice(-2)).toEqual(["0", "–"]);
    expect(total()).toBeNull(); // single value: no Total row
  });

  it("the (empty) value shows – and makes the Total –", () => {
    render(
      <BreakdownView
        b={bd([
          ["", 4],
          ["a", 6],
        ])}
        accountCounts={new Map([["a", 3]])}
      />,
    );
    expect(rows().map((r) => r.slice(-2))).toEqual([
      ["–", "–"],
      ["3", "2:1"],
    ]);
    expect(total()!.slice(-2)).toEqual(["–", "–"]);
  });

  it("only the Account Groups card has account columns", () => {
    render(
      <BreakdownView b={bd([["a", 10]])} accountCounts={new Map([["a", 5]])} />,
    );
    expect(headers()).toContain("Accounts");
    expect(
      cells(
        screen
          .getByRole("table", { name: "Inputs" })
          .querySelector("thead tr")!,
      ),
    ).not.toContain("Accounts");
  });

  it("without accountCounts every group shows –", () => {
    render(
      <BreakdownView
        b={bd([
          ["a", 10],
          ["b", 10],
        ])}
      />,
    );
    expect(rows().map((r) => r.slice(-2))).toEqual([
      ["–", "–"],
      ["–", "–"],
    ]);
  });

  describe("Now | New", () => {
    it("drops groups the build removes from the Total's accounts, using the New count", () => {
      render(
        <BreakdownView
          before={bd([
            ["a", 60],
            ["b", 40],
          ])}
          b={bd([
            ["a", 100],
            ["b", 0],
          ])}
          accountCounts={
            new Map([
              ["a", 50],
              ["b", 25],
            ])
          }
        />,
      );
      // Columns: value, Now, New, Share, Accounts, Tasks : account
      expect(headers()).toEqual([
        "Account Group",
        "Now",
        "New",
        "Share",
        "Accounts",
        "Tasks : account",
      ]);
      expect(rows().map((r) => r.slice(-2))).toEqual([
        ["50", "2:1"],
        ["25", "0:1"],
      ]);
      expect(total()!.slice(-2)).toEqual(["50", "2:1"]);
    });

    it("a dropped group with an unknown count doesn't make the Total –", () => {
      render(
        <BreakdownView
          before={bd([
            ["a", 60],
            ["b", 40],
          ])}
          b={bd([
            ["a", 100],
            ["b", 0],
          ])}
          accountCounts={new Map([["a", 50]])}
        />,
      );
      expect(total()!.slice(-2)).toEqual(["50", "2:1"]);
    });

    it("a group the build adds with an unknown count makes the Total –", () => {
      render(
        <BreakdownView
          before={bd([["a", 100]])}
          b={bd([
            ["a", 50],
            ["b", 50],
          ])}
          accountCounts={new Map([["a", 50]])}
        />,
      );
      expect(total()!.slice(-2)).toEqual(["–", "–"]);
    });
  });
});
