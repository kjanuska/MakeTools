/// <reference types="node" />
import { optionLabels, pickOption } from "../../test/pickOption";
import { fileItem } from "../../test/fileList";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import { askSaveDiscardCancel, confirmAction, showMessage } from "../../lib/dialogs";
import { TASK_COL as C } from "../../lib/formats/tasks";
import { getMakebotPath, getSiteNotes, getSites, setSiteNotes } from "../../lib/settings";
import { guardWindowClose } from "../../lib/window";
import { backend, H, ROOT, task, taskFile } from "./testing";

vi.mock("../../lib/settings", () => ({
  getMakebotPath: vi.fn(),
  setMakebotPath: vi.fn(),
  getShortcutOverrides: vi.fn(async () => ({})),
  setShortcutOverrides: vi.fn(async () => {}),
  getSites: vi.fn(),
  getSiteNotes: vi.fn(async () => ({})),
  setSiteNotes: vi.fn(async () => {}),
  setSites: vi.fn(async () => {}),
  getLogsPath: vi.fn(async () => null),
  setLogsPath: vi.fn(async () => {}),
}));
vi.mock("../../lib/dialogs", () => ({
  pickFolder: vi.fn(),
  confirmAction: vi.fn(),
  askSaveDiscardCancel: vi.fn(),
  showMessage: vi.fn(),
}));
vi.mock("../../lib/window", () => ({ guardWindowClose: vi.fn(), appReady: vi.fn(async () => {}) }));

beforeEach(() => {
  vi.mocked(getMakebotPath).mockResolvedValue(ROOT);
  vi.mocked(guardWindowClose).mockResolvedValue(() => {});
  vi.mocked(confirmAction).mockResolvedValue(true);
  vi.mocked(getSites).mockResolvedValue(["kith.com", "shop.topps.com"]);
});

const btn = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
const status = () => screen.getByRole("status").textContent ?? "";
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const set = (label: string, value: string) =>
  field(label).getAttribute("role") === "combobox" ? pickOption(field(label), value) : fireEvent.change(field(label), { target: { value } });
/** Cells of a table row: the row's heading, then its cells. */
const cells = (r: Element) => [...r.querySelectorAll("th, td")].map((t) => t.textContent);
/** Body rows of a counts table as [value, tasks, share], or [value, now, new, share] while comparing. */
const table = (name: string) => [...screen.getByRole("table", { name }).querySelectorAll("tbody tr")].map(cells);
const headers = (name: string) => cells(screen.getByRole("table", { name }).querySelector("thead tr")!);
const totalRow = (name: string) => {
  const r = screen.getByRole("table", { name }).querySelector("tfoot tr");
  return r ? cells(r) : null;
};

/** Opens a task file on its Tasks view, with the links to other folders loaded. */
async function openFile(name: string) {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Tasks" }));
  await screen.findByRole("heading", { name: "Task files" });
  fireEvent.click(await screen.findByRole("button", { name: fileItem(name) }));
  await screen.findByRole("heading", { name: name.replace(/\.\w+$/, "") });
  tab("Tasks");
  // ALL rows count once the profile groups are known.
  await waitFor(() => expect(screen.getByRole("table", { name: "Profile Groups" })).toBeTruthy());
  await waitFor(() => expect((screen.getByLabelText("Profile Group") as HTMLSelectElement).value).not.toBe(""));
}

describe("task counts", () => {
  it("opens on the Tasks view: tasks per group, profile, input, proxy group and mode", async () => {
    backend({ "s.csv": taskFile([task(), task({ name: "2", proxy: "us", input: "other", mode: "direct" })]) });
    await openFile("s.csv");
    await waitFor(() => expect(document.querySelector(".breakdown-total")!.textContent).toBe("4 tasks"));
    expect(table("Profile Groups")).toEqual([["25", "4", "100%"]]);
    // Nothing to compare: one Tasks column, labelled, with a total row when there's more than one value.
    expect(headers("Proxy Groups")).toEqual(["Proxy Group", "Tasks", "Share"]);
    expect(headers("Profiles in 25")).toEqual(["Profile", "Tasks", "Share"]);
    expect(totalRow("Proxy Groups")).toEqual(["Total", "4", "100%"]);
    expect(totalRow("Profile Groups")).toBeNull();
    expect(screen.queryByText(/Now: the file as it is/)).toBeNull();
    expect(table("Profiles in 25")).toEqual([
      ["1", "1", "25%"],
      ["2", "2", "50%"],
      ["3", "1", "25%"],
    ]);
    expect(table("Inputs")).toEqual([
      ["box logo -tee", "3", "75%"],
      ["other", "1", "25%"],
    ]);
    expect(table("Proxy Groups")).toEqual([
      ["wealth", "3", "75%"],
      ["us", "1", "25%"],
    ]);
    expect(table("Modes")).toEqual([
      ["preload", "3", "75%"],
      ["direct", "1", "25%"],
    ]);
    expect(status()).toContain("No errors");
    // Builder and counts are one view, and the counts have no bars.
    expect(screen.queryByRole("tab", { name: "Builder" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Apply to file" })).toBeNull();
    expect(document.querySelector(".bar")).toBeNull();
  });

  it("flags rows whose count isn't known", async () => {
    backend({ "s.csv": taskFile([task(), task({ group: "gone" })]) });
    await openFile("s.csv");
    await waitFor(() => expect(screen.getByText(/1 row in the file not counted/)).toBeTruthy());
  });

  it("the grid is under Raw rows, and the view is remembered per file", async () => {
    backend({ "raw.csv": taskFile([task()]) });
    await openFile("raw.csv");
    tab("Raw rows");
    expect(await screen.findByLabelText("Row 1 profileGroup")).toBeTruthy();
    fireEvent.click(btn("← All task files"));
    fireEvent.click(await screen.findByRole("button", { name: fileItem("raw") }));
    expect(await screen.findByLabelText("Row 1 profileGroup")).toBeTruthy();
  });

  it("a file with the wrong header is read-only and can't be rebuilt", async () => {
    backend({ "bad.csv": "a,b,c\n1,2,3\n" });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Tasks" }));
    fireEvent.click(await screen.findByRole("button", { name: fileItem("bad") }));
    await screen.findByRole("heading", { name: "bad" });
    tab("Tasks");
    expect(screen.getByText(/open read-only and can't be rebuilt/)).toBeTruthy();
    expect(screen.queryByLabelText("Total tasks for 25")).toBeNull();
  });
});

describe("task builder", () => {
  it("starts from the file's counts", async () => {
    backend({ "b.csv": taskFile([task(), task({ name: "2", input: "other", proxy: "us" })]) });
    await openFile("b.csv");
    expect((screen.getByLabelText("Profile Group") as HTMLSelectElement).value).toBe("25");
    expect(field("Total tasks for 25").value).toBe("4");
    expect(field("Input 1").value).toBe("box logo -tee");
    expect(field("Input 1 %").value).toBe("75");
    expect(field("Input 2").value).toBe("other");
    expect(field("Input 2 %").value).toBe("25");
    fireEvent.click(btn("Tasks per profile…"));
    expect(field("25 / 2 tasks").value).toBe("2");
    // The result preview matches the file.
    expect(table("Proxy Groups")).toEqual([
      ["wealth", "3", "75%"],
      ["us", "1", "25%"],
    ]);
  });

  it("searches the Profile Group list by group name; re-picking the group keeps uneven counts", async () => {
    backend({ "b.csv": taskFile([task(), task({ name: "2", input: "other", proxy: "us" })]) });
    await openFile("b.csv");
    fireEvent.click(btn("Tasks per profile…"));
    set("25 / 2 tasks", "3");
    const trigger = screen.getByLabelText("Profile Group");
    fireEvent.click(trigger);
    const search = screen.getByLabelText("Search options");
    expect(document.activeElement).toBe(search);
    const list = () => within(document.getElementById(trigger.getAttribute("aria-controls")!)!);
    const labels = () => list().queryAllByRole("option").map((o) => o.textContent);
    expect(labels()).toEqual(["5 (1 profile)", "25 (3 profiles)"]);
    // The count text isn't searched.
    fireEvent.change(search, { target: { value: " PROF " } });
    expect(labels()).toEqual([]);
    expect(screen.getByText("No matches")).toBeTruthy();
    fireEvent.change(search, { target: { value: "25" } });
    expect(labels()).toEqual(["25 (3 profiles)"]);
    expect(list().getByRole("option", { name: "25 (3 profiles)" }).getAttribute("aria-selected")).toBe("true");
    // Re-picking the selected group only closes the menu.
    fireEvent.keyDown(search, { key: "Enter" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(field("25 / 2 tasks").value).toBe("3");
    // Picking another group spreads the total evenly over it.
    pickOption(trigger, "5");
    expect(trigger.textContent).toContain("5 (1 profile)");
  });

  it("builds a whole file: review, apply as an unsaved change, then save", async () => {
    const { disk, saves } = backend({ "b.csv": taskFile([task()]) });
    await openFile("b.csv");
    set("Total tasks for 25", "6");
    // "+" adds a row; one value at 100% counts as evenly distributed, so the two get 50% each.
    fireEvent.click(btn("Add Proxy Group for input 1"));
    set("Proxy Group for input 1 2", "us");
    expect(field("Proxy Group for input 1 1 %").value).toBe("50");
    expect(field("Proxy Group for input 1 2 %").value).toBe("50");
    expect(field("Proxy Group for input 1 2 %").disabled).toBe(true);
    set("Input 1", "  box   logo ");
    // The counts show how the file would change.
    expect(headers("Proxy Groups")).toEqual(["Proxy Group", "Now", "New", "Share"]);
    expect(table("Proxy Groups")).toEqual([
      ["wealth", "3", "3", "50%"],
      ["us", "0", "3", "50%"],
    ]);
    expect(totalRow("Proxy Groups")).toEqual(["Total", "3", "6", "100%"]);
    // Only counts that change are marked.
    const marked = [...screen.getByRole("table", { name: "Proxy Groups" }).querySelectorAll(".changed-num")];
    expect(marked.map((c) => c.textContent)).toEqual(["3"]);
    expect(marked[0].closest("tr")!.querySelector("th")!.textContent).toBe("us");
    expect(table("Profiles in 25")).toEqual([
      ["1", "1", "2", "33.3%"],
      ["2", "1", "2", "33.3%"],
      ["3", "1", "2", "33.3%"],
    ]);
    expect(screen.getByText("Now: the file as it is. New: what Save would write.")).toBeTruthy();
    expect(screen.getByText(/Save replaces every task row with 6 generated rows/)).toBeTruthy();
    // Builder edits are unsaved changes; nothing is written until Save.
    expect(status()).toContain("Unsaved changes");
    expect(saves()).toHaveLength(0);

    // One Save puts the build in the file and writes it.
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    await waitFor(() => expect(status()).toContain("Saved. The previous version was backed up."));
    expect(status()).not.toContain("Unsaved changes");
    expect(btn("Save").disabled).toBe(true);
    // The saved file is now what the counts compare against.
    expect(table("Profiles in 25")).toEqual([
      ["1", "2", "33.3%"],
      ["2", "2", "33.3%"],
      ["3", "2", "33.3%"],
    ]);
    const text = disk.get(`${ROOT}\\task\\b.csv`)!;
    const lines = text.split("\n");
    expect(lines[0]).toBe(H);
    expect(text.endsWith("\n")).toBe(true);
    const rows = lines.slice(1, -1).map((l) => l.split(","));
    expect(rows).toHaveLength(6);
    expect(rows.map((r) => r[C.profileName])).toEqual(["1", "2", "3", "1", "2", "3"]);
    expect(rows.filter((r) => r[C.proxyGroup] === "us")).toHaveLength(3);
    expect(rows.every((r) => r[C.input] === "box logo" && r[C.site] === "kith.com" && r[C.delay] === "3000")).toBe(true);
  });

  it("problems block saving, with a list of what to fix", async () => {
    backend({ "b.csv": taskFile([task()]) });
    await openFile("b.csv");
    // Untick "Distribute evenly" to type %s.
    fireEvent.click(screen.getByLabelText("Distribute Input evenly"));
    fireEvent.click(btn("Add Input"));
    set("Input 2", "second");
    set("Input 2 %", "40");
    expect(btn("Save").disabled).toBe(true);
    const problems = within(screen.getByRole("list", { name: "Problems" }));
    expect(problems.getByText("Input %s must add up to 100.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Distribute Input evenly"));
    expect(field("Input 1 %").value).toBe("50");
    expect(field("Input 2 %").value).toBe("50");
    expect(screen.queryByRole("list", { name: "Problems" })?.textContent).toBeUndefined();
    expect(btn("Save").disabled).toBe(false);
  });

  it("each share shows its % and its tasks, and editing one updates the other", async () => {
    backend({ "b.csv": taskFile([task(), task({ name: "2", input: "other", proxy: "us" })]) });
    await openFile("b.csv");
    expect(screen.queryByLabelText("Enter shares as")).toBeNull();
    expect(field("Input 1 tasks").value).toBe("3");
    expect(field("Input 2 tasks").value).toBe("1");
    expect(field("Input 1 %").value).toBe("75");
    expect(status()).not.toContain("Unsaved changes");
    set("Input 1 tasks", "2");
    expect(field("Input 1 %").value).toBe("50");
    expect(btn("Save").disabled).toBe(true);
    expect(screen.getByText("Input %s must add up to 100.")).toBeTruthy();
    expect(screen.getByText("Total 75% · 3 of 4 tasks (must be 100%)")).toBeTruthy();
    set("Input 2 %", "50");
    expect(field("Input 2 tasks").value).toBe("2");
    expect(btn("Save").disabled).toBe(false);
  });

  it("the tasks box is empty and disabled with nothing to count from", async () => {
    backend({ "b.csv": taskFile([task(), task({ name: "2", input: "other", proxy: "us" })]) });
    await openFile("b.csv");
    set("Input 1 %", "60");
    set("Total tasks for 25", "0");
    expect(field("Input 1 tasks").disabled).toBe(true);
    expect(field("Input 1 tasks").value).toBe("");
    expect(field("Input 1 %").disabled).toBe(false);
  });

  it("Ctrl+S saves the build too", async () => {
    const { disk, saves } = backend({ "k.csv": taskFile([task({ name: "1" })]) });
    await openFile("k.csv");
    set("Total tasks for 25", "2");
    fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
    await waitFor(() => expect(saves()).toHaveLength(1));
    const rows = disk.get(`${ROOT}\\task\\k.csv`)!.split("\n").slice(1, -1);
    expect(rows).toHaveLength(2);
  });

  it("Save writes raw-row edits as before when the builder is untouched", async () => {
    const { saves } = backend({ "w.csv": taskFile([task()]) });
    await openFile("w.csv");
    expect(btn("Save").disabled).toBe(true);
    tab("Raw rows");
    fireEvent.change(await screen.findByLabelText("Row 1 delay"), { target: { value: "4000" } });
    fireEvent.blur(screen.getByLabelText("Row 1 delay"));
    tab("Tasks");
    await waitFor(() => expect(btn("Save").disabled).toBe(false));
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
  });

  it("each input has its own splits", async () => {
    const { disk, saves } = backend({ "b.csv": taskFile([task({ name: "1" }), task({ name: "1", input: "cards" })]) });
    await openFile("b.csv");
    fireEvent.click(btn("Splits for input 2"));
    set("Site for input 2 1", "shop.topps.com");
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(disk.get(`${ROOT}\\task\\b.csv`)).toBe(
      taskFile([task({ name: "1" }), task({ name: "1", input: "cards", site: "shop.topps.com" })]),
    );
  });
});

describe("task builder: field editors", () => {
  it("mode: adds, reorders and removes parts, keeping their order", async () => {
    const { disk, saves } = backend({ "b.csv": taskFile([task({ name: "1", mode: "preload" })]) });
    await openFile("b.csv");
    const label = "Mode for input 1 1";
    fireEvent.click(screen.getByLabelText(label));
    const editor = screen.getByRole("dialog", { name: `Edit ${label}` });
    pickOption(within(editor).getByLabelText("Add part"), "wait");
    pickOption(within(editor).getByLabelText("Add part"), "stuck");
    const chips = () => [...screen.getByLabelText(label).querySelectorAll(".chip")].map((c) => c.textContent);
    expect(chips()).toEqual(["preload", "wait", "stuck"]);
    fireEvent.click(within(editor).getByRole("button", { name: "Move stuck left" }));
    fireEvent.click(within(editor).getByRole("button", { name: "Remove preload" }));
    fireEvent.click(within(editor).getByRole("button", { name: "Done" }));
    expect(chips()).toEqual(["stuck", "wait"]);
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(disk.get(`${ROOT}\\task\\b.csv`)).toBe(taskFile([task({ name: "1", mode: "stuckwait" })]));
  });

  it("mode: removing the last part then adding one by mouse keeps the editor open and saves", async () => {
    const { disk, saves } = backend({ "b.csv": taskFile([task({ name: "1", mode: "preload" })]) });
    await openFile("b.csv");
    const label = "Mode for input 1 1";
    fireEvent.click(screen.getByLabelText(label));
    const editor = screen.getByRole("dialog", { name: `Edit ${label}` });
    fireEvent.click(within(editor).getByRole("button", { name: "Remove preload" }));
    pickOption(within(editor).getByLabelText("Add part"), "wait");
    expect(screen.getByRole("dialog", { name: `Edit ${label}` })).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("dialog", { name: `Edit ${label}` })).toBeNull();
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(disk.get(`${ROOT}\\task\\b.csv`)).toBe(taskFile([task({ name: "1", mode: "wait" })]));
  });

  it("mode offers every part", async () => {
    backend({ "b.csv": taskFile([task()]) });
    await openFile("b.csv");
    fireEvent.click(screen.getByLabelText("Mode for input 1 1"));
    const options = optionLabels(screen.getByLabelText("Add part"));
    expect(options).toEqual([
      "preload", "direct", "safe", "fast", "human", "wait", "pause", "login", "stuck",
      "shoppay", "lite", "store", "free", "cod", "paypal", "monitor",
    ]);
  });

  it("cart quantity and delay are spin buttons; color is text", async () => {
    backend({ "b.csv": taskFile([task()]) });
    await openFile("b.csv");
    const qty = field("Cart Quantity for input 1 1");
    expect([qty.type, qty.min, qty.step]).toEqual(["number", "1", "1"]);
    const delay = field("Delay (ms) for input 1 1");
    expect([delay.type, delay.min, delay.step]).toEqual(["number", "0", "100"]);
    expect(field("Color for input 1 1").type).toBe("text");
  });

  const SIZE = "Size for input 1 1";
  const sizeMenu = () => within(screen.getByRole("dialog", { name: `Edit ${SIZE}` }));
  const tick = (name: string) => fireEvent.click(sizeMenu().getByRole("checkbox", { name }));
  const shown = () => screen.getByLabelText(SIZE).querySelector(".size-list")!.textContent;

  it("size: ticked in a dropdown, shown as a list, saved joined with &", async () => {
    const { disk, saves } = backend({ "b.csv": taskFile([task({ name: "1", size: "4&9" })]) });
    await openFile("b.csv");
    expect(shown()).toBe("4, 9");
    expect(btn("Save").disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(SIZE));
    const options = sizeMenu().getAllByRole("checkbox") as HTMLInputElement[];
    expect(options).toHaveLength(26);
    expect(options.filter((o) => o.checked).map((o) => o.parentElement!.textContent!.trim())).toEqual(["4", "9"]);
    expect(options[25].parentElement!.textContent!.trim()).toBe("Custom");
    // The dropdown stays open for several picks.
    tick("10");
    tick("8.5");
    tick("10");
    expect(shown()).toBe("4, 8.5, 9");
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("dialog", { name: `Edit ${SIZE}` })).toBeNull();
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(disk.get(`${ROOT}\\task\\b.csv`)).toBe(taskFile([task({ name: "1", size: "4&8.5&9" })]));
  });

  it("size: shift-click ticks or unticks a range from the last click, once", async () => {
    const { disk, saves } = backend({ "b.csv": taskFile([task({ name: "1", size: "9" })]) });
    await openFile("b.csv");
    fireEvent.click(screen.getByLabelText(SIZE));
    const box = (name: string) => sizeMenu().getByRole("checkbox", { name });
    tick("5");
    fireEvent.click(box("7"), { shiftKey: true });
    expect(shown()).toBe("5, 5.5, 6, 6.5, 7, 9");
    // Unticking from the anchor, high to low.
    fireEvent.click(box("6"));
    fireEvent.click(box("5"), { shiftKey: true });
    expect(shown()).toBe("6.5, 7, 9");
    // Closing forgets the anchor: shift-click is then a plain click.
    fireEvent.mouseDown(document.body);
    fireEvent.click(screen.getByLabelText(SIZE));
    fireEvent.click(box("12"), { shiftKey: true });
    expect(shown()).toBe("6.5, 7, 9, 12");
    fireEvent.mouseDown(document.body);
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(disk.get(`${ROOT}\\task\\b.csv`)).toBe(taskFile([task({ name: "1", size: "6.5&7&9&12" })]));
  });

  it("size: Custom is free text, and stays a text box while a list of sizes is typed", async () => {
    const { disk, saves } = backend({ "b.csv": taskFile([task({ name: "1", size: "9&10" })]) });
    await openFile("b.csv");
    fireEvent.click(screen.getByLabelText(SIZE));
    tick("Custom");
    expect(screen.queryByRole("dialog", { name: `Edit ${SIZE}` })).toBeNull();
    expect([field(SIZE).tagName, field(SIZE).value]).toEqual(["INPUT", "9&10"]);
    set(SIZE, "9");
    expect(field(SIZE).tagName).toBe("INPUT");
    set(SIZE, "Medium&Large");
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(disk.get(`${ROOT}\\task\\b.csv`)).toBe(taskFile([task({ name: "1", size: "Medium&Large" })]));
  });

  it("size: a value that isn't a list of sizes opens as custom; picking a size replaces it, and picking none is random", async () => {
    const { disk, saves } = backend({ "b.csv": taskFile([task({ name: "1", size: "S&M" })]) });
    await openFile("b.csv");
    expect(field(SIZE).value).toBe("S&M");
    fireEvent.click(btn(`Pick sizes: ${SIZE}`));
    expect((sizeMenu().getByRole("checkbox", { name: "Custom" }) as HTMLInputElement).checked).toBe(true);
    tick("11");
    expect(shown()).toBe("11");
    tick("11");
    expect(shown()).toBe("random");
    // Escape closes the dropdown.
    fireEvent.keyDown(sizeMenu().getByRole("checkbox", { name: "11" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: `Edit ${SIZE}` })).toBeNull();
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(disk.get(`${ROOT}\\task\\b.csv`)).toBe(taskFile([task({ name: "1", size: "random" })]));
  });

  it("size: random shows as nothing picked, and an emptied custom box means random", async () => {
    const { disk, saves } = backend({ "b.csv": taskFile([task({ name: "1", size: "S&M" })]) });
    await openFile("b.csv");
    // Unticking Custom drops the text.
    fireEvent.click(btn(`Pick sizes: ${SIZE}`));
    tick("Custom");
    expect(shown()).toBe("random");
    expect((sizeMenu().getAllByRole("checkbox") as HTMLInputElement[]).some((o) => o.checked)).toBe(false);
    // Custom from random starts empty; typing "random" out shows it.
    tick("Custom");
    expect([field(SIZE).value, field(SIZE).placeholder]).toEqual(["", "random"]);
    set(SIZE, "random");
    expect(field(SIZE).value).toBe("random");
    set(SIZE, "whole");
    set(SIZE, "");
    expect(field(SIZE).value).toBe("");
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(disk.get(`${ROOT}\\task\\b.csv`)).toBe(taskFile([task({ name: "1", size: "random" })]));
  });

  it("size: a new size row starts as random", async () => {
    backend({ "b.csv": taskFile([task({ name: "1", size: "9" })]) });
    await openFile("b.csv");
    fireEvent.click(btn("Add Size for input 1"));
    expect(screen.getByLabelText("Size for input 1 2").querySelector(".size-list")!.textContent).toBe("random");
    expect(btn("Save").disabled).toBe(true); // one task: the counts don't change
    expect(screen.queryByRole("list", { name: "Problems" })).toBeNull();
  });
});

describe("task builder: starting again", () => {
  it("nothing to save until the build differs; Discard goes back to the file", async () => {
    backend({ "r.csv": taskFile([task()]) });
    await openFile("r.csv");
    expect(btn("Save").disabled).toBe(true);
    expect(btn("Discard changes").disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Reset to file" })).toBeNull();
    set("Total tasks for 25", "9");
    expect(btn("Save").disabled).toBe(false);
    expect(status()).toContain("Unsaved changes");
    expect(table("Profile Groups")).toEqual([["25", "3", "9", "100%"]]);
    fireEvent.click(btn("Discard changes"));
    await waitFor(() => expect(field("Total tasks for 25").value).toBe("3"));
    await waitFor(() => expect(table("Profile Groups")).toEqual([["25", "3", "100%"]]));
    await waitFor(() => expect(status()).not.toContain("Unsaved changes"));
  });

  it("Discard asks first, and Cancel keeps the edits", async () => {
    backend({ "r.csv": taskFile([task()]) });
    await openFile("r.csv");
    set("Total tasks for 25", "9");
    vi.mocked(confirmAction).mockResolvedValueOnce(false);
    fireEvent.click(btn("Discard changes"));
    await waitFor(() => expect(confirmAction).toHaveBeenCalled());
    expect(field("Total tasks for 25").value).toBe("9");
  });

  it("an edit that gives the same counts has nothing to save", async () => {
    const { saves } = backend({ "r.csv": taskFile([task()]) });
    await openFile("r.csv");
    set("Total tasks for 25", "9");
    set("Total tasks for 25", "3");
    expect(btn("Save").disabled).toBe(true);
    expect(saves()).toHaveLength(0);
  });
});

describe("task builder: lists", () => {
  it("distributing evenly keeps %s equal when rows are added and removed", async () => {
    backend({ "e.csv": taskFile([task()]) });
    await openFile("e.csv");
    const even = screen.getByLabelText("Distribute Mode for input 1 evenly") as HTMLInputElement;
    expect(even.checked).toBe(true);
    fireEvent.click(btn("Add Mode for input 1"));
    fireEvent.click(btn("Add Mode for input 1"));
    expect([1, 2, 3].map((i) => field(`Mode for input 1 ${i} %`).value)).toEqual(["33.33", "33.33", "33.33"]);
    expect(screen.getAllByText(/^Total 100%/).length).toBeGreaterThan(0);
    fireEvent.click(btn("Remove Mode for input 1 3"));
    expect([1, 2].map((i) => field(`Mode for input 1 ${i} %`).value)).toEqual(["50", "50"]);
    // Unticked: the %s stay and can be typed.
    fireEvent.click(even);
    expect(field("Mode for input 1 1 %").disabled).toBe(false);
    set("Mode for input 1 1 %", "75");
    expect(screen.getByText(/^Total 125% .*must be 100%/)).toBeTruthy();
  });

  it("unticking Distribute evenly puts back the %s from before it was ticked", async () => {
    backend({ "u.csv": taskFile([task(), task(), task({ proxy: "us" })]) });
    await openFile("u.csv");
    const pct = (i: number) => field(`Proxy Group for input 1 ${i} %`).value;
    const even = () => screen.getByLabelText("Distribute Proxy Group for input 1 evenly");
    expect([pct(1), pct(2)]).toEqual(["66.67", "33.33"]);
    fireEvent.click(even());
    expect([pct(1), pct(2)]).toEqual(["50", "50"]);
    fireEvent.click(even());
    expect([pct(1), pct(2)]).toEqual(["66.67", "33.33"]);
    // Back to exactly the file's split: nothing to save.
    expect(btn("Save").disabled).toBe(true);
  });

  it("rows added while ticked keep their even share; removed rows drop out", async () => {
    backend({ "u.csv": taskFile([task(), task(), task({ proxy: "us" })]) });
    await openFile("u.csv");
    const pct = (i: number) => field(`Proxy Group for input 1 ${i} %`).value;
    const even = () => screen.getByLabelText("Distribute Proxy Group for input 1 evenly");
    fireEvent.click(even());
    fireEvent.click(btn("Add Proxy Group for input 1"));
    expect([1, 2, 3].map(pct)).toEqual(["33.33", "33.33", "33.33"]);
    fireEvent.click(btn("Remove Proxy Group for input 1 1"));
    expect([1, 2].map(pct)).toEqual(["50", "50"]);
    fireEvent.click(even());
    // The "us" row gets its 33.33 back; the added row keeps its 50.
    expect([1, 2].map(pct)).toEqual(["33.33", "50"]);
    expect(screen.getByText(/^Total 83.33% .*must be 100%/)).toBeTruthy();
  });

  it("an uneven split from the file starts unticked", async () => {
    backend({ "u.csv": taskFile([task(), task(), task({ proxy: "us" })]) });
    await openFile("u.csv");
    expect((screen.getByLabelText("Distribute Proxy Group for input 1 evenly") as HTMLInputElement).checked).toBe(false);
    expect(field("Proxy Group for input 1 1 %").value).toBe("66.67");
  });

  it("uses readable field names (the file keeps its column names: see the save test)", async () => {
    backend({ "n.csv": taskFile([task()]) });
    await openFile("n.csv");
    const builder = within(document.querySelector<HTMLElement>(".task-builder")!);
    for (const name of ["Proxy Group", "Mode", "Site", "Size", "Color", "Account Group", "Cart Quantity", "Delay (ms)"]) {
      expect(builder.getByRole("heading", { name })).toBeTruthy();
    }
    expect(builder.queryByRole("heading", { name: "proxyGroup" })).toBeNull();
  });
});

describe("account counts in the counts", () => {
  it("shows accounts and tasks per account without visiting the Accounts tab", async () => {
    backend({ "n.csv": taskFile([task(), task()]) });
    await openFile("n.csv");
    await waitFor(() => expect(table("Account Groups")).toEqual([["example", "6", "100%", "1", "6:1"]]));
    expect(headers("Account Groups")).toEqual(["Account Group", "Tasks", "Share", "Accounts", "Tasks : account"]);
  });
});

describe("task builder: after saving", () => {
  it("keeps showing each input's own split after Save", async () => {
    const { saves } = backend({ "c.csv": taskFile([task({ name: "1" }), task({ name: "1", input: "cards" })]) });
    await openFile("c.csv");
    fireEvent.click(btn("Splits for input 2"));
    set("Site for input 2 1", "shop.topps.com");
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    // The inputs' panels start collapsed again, summing up each input's splits.
    const brief = (n: number) => btn(`Splits for input ${n}`).querySelector(".input-splits-brief")!.textContent;
    expect(brief(1)).toContain("Site: kith.com");
    expect(brief(2)).toContain("Site: shop.topps.com");
    fireEvent.click(btn("Splits for input 2"));
    expect((screen.getByLabelText("Site for input 2 1") as HTMLSelectElement).value).toBe("shop.topps.com");
  });

  it("after discarding, the builder reads the file again", async () => {
    backend({ "x.csv": taskFile([task({ name: "1" }), task({ name: "1", input: "cards" })]) });
    await openFile("x.csv");
    fireEvent.click(btn("Splits for input 1"));
    set("Site for input 1 1", "shop.topps.com");
    set("Total tasks for 25", "4");
    await waitFor(() => expect(status()).toContain("Unsaved changes"));
    fireEvent.click(btn("Discard changes"));
    await waitFor(() => expect(status()).not.toContain("Unsaved changes"));
    expect(field("Total tasks for 25").value).toBe("2");
    expect(btn("Splits for input 1").querySelector(".input-splits-brief")!.textContent).toContain("Site: kith.com");
  });
});

describe("task builder: each input's splits", () => {
  it("there's no shared 'splits for every input' section or dialog", async () => {
    backend({ "d.csv": taskFile([task({ name: "1" }), task({ name: "1", input: "cards" })]) });
    await openFile("d.csv");
    expect(screen.queryByText(/Splits for every input/)).toBeNull();
    expect(screen.queryByText(/all inputs/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Custom/ })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("with several inputs, each input's splits start collapsed and open under it", async () => {
    backend({ "d.csv": taskFile([task({ name: "1" }), task({ name: "1", input: "cards" })]) });
    await openFile("d.csv");
    const toggle = btn("Splits for input 2");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain('Splits for "cards"');
    expect(toggle.querySelector(".input-splits-brief")!.textContent).toBe(
      "Proxy Group: wealth · Mode: preload · Site: kith.com · Size: random · Color: random · Account Group: example · Cart Quantity: 1 · Delay (ms): 3000",
    );
    expect(screen.queryByLabelText("Site for input 2 1")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    // A card per field, with names and hints, under that input's row.
    const panel = within(toggle.closest(".input-splits") as HTMLElement);
    for (const name of ["Proxy Group", "Mode", "Site", "Size", "Color", "Account Group", "Cart Quantity", "Delay (ms)"]) {
      expect(panel.getByRole("heading", { name })).toBeTruthy();
    }
    expect(panel.getByText("Which proxy list the tasks use")).toBeTruthy();
    expect((panel.getByLabelText("Site for input 2 1") as HTMLSelectElement).value).toBe("kith.com");
    expect(panel.getByRole("button", { name: "Add Site for input 2" })).toBeTruthy();
    expect(panel.getByLabelText("Distribute Site for input 2 evenly")).toBeTruthy();
    // Input 1 stays collapsed; input 2 collapses again.
    expect(screen.queryByLabelText("Site for input 1 1")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.queryByLabelText("Site for input 2 1")).toBeNull();
  });

  it("a lone input's splits start open", async () => {
    backend({ "d.csv": taskFile([task()]) });
    await openFile("d.csv");
    expect(btn("Splits for input 1").getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByLabelText("Site for input 1 1")).toBeTruthy();
  });

  it("edits to one input's split change only that input, and the counts show it", async () => {
    backend({ "d.csv": taskFile([task({ name: "1" }), task({ name: "1", input: "cards" })]) });
    await openFile("d.csv");
    fireEvent.click(btn("Splits for input 2"));
    set("Site for input 2 1", "shop.topps.com");
    expect(table("Sites")).toEqual([
      ["kith.com", "2", "1", "50%"],
      ["shop.topps.com", "0", "1", "50%"],
    ]);
    fireEvent.click(btn("Splits for input 1"));
    expect((screen.getByLabelText("Site for input 1 1") as HTMLSelectElement).value).toBe("kith.com");
  });

  it("a new input copies the last input's splits and opens them", async () => {
    backend({ "d.csv": taskFile([task({ name: "1", proxy: "us" })]) });
    await openFile("d.csv");
    fireEvent.click(btn("Add Input"));
    const toggle = btn("Splits for input 2");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect((screen.getByLabelText("Proxy Group for input 2 1") as HTMLSelectElement).value).toBe("us");
    // Its own copy: changing it leaves input 1 alone.
    set("Proxy Group for input 2 1", "wealth");
    expect((screen.getByLabelText("Proxy Group for input 1 1") as HTMLSelectElement).value).toBe("us");
  });

  it("a panel's open state stays with its input when an input above is removed", async () => {
    backend({
      "d.csv": taskFile([task({ name: "1" }), task({ name: "1", input: "cards" }), task({ name: "1", input: "third" })]),
    });
    await openFile("d.csv");
    fireEvent.click(btn("Splits for input 3"));
    fireEvent.click(btn("Remove Input 1"));
    // "third" is now input 2, still open; "cards" (now input 1) still collapsed.
    expect(btn("Splits for input 2").getAttribute("aria-expanded")).toBe("true");
    expect(btn("Splits for input 2").textContent).toContain('"third"');
    expect(btn("Splits for input 1").getAttribute("aria-expanded")).toBe("false");
  });
});

describe("task file header", () => {
  it("sits flush with the top of the scrolling area (no padding for content to show through)", async () => {
    backend({ "h.csv": taskFile([task()]) });
    await openFile("h.csv");
    // tasks.css takes .main's padding away when a task file is its direct child, and
    // the sticky header sticks at top 0 across the full width.
    expect(document.querySelector("main.main > .task-file > .task-head")).toBeTruthy();
    const css = fs.readFileSync(path.join(__dirname, "tasks.css"), "utf8");
    expect(css).toMatch(/\.main:has\(> \.task-file\) \{\s*padding: 0;/);
    expect(css).toMatch(/\.task-head \{[^}]*position: sticky;[^}]*top: 0;[^}]*margin: 0 -20px/);
    expect(css).toMatch(/\.task-file \{\s*padding: 0 20px/);
  });

  it("holds just Save and Discard changes, in the sticky header", async () => {
    backend({ "h.csv": taskFile([task()]) });
    await openFile("h.csv");
    const head = document.querySelector(".task-head")!;
    const bar = within(screen.getByRole("toolbar", { name: "Task file actions" }));
    expect(head.contains(screen.getByRole("toolbar", { name: "Task file actions" }))).toBe(true);
    expect(bar.getAllByRole("button").map((b) => b.textContent)).toEqual(["Save", "Discard changes"]);
    // The file name and tabs are in the header too; the builder isn't.
    expect(within(head as HTMLElement).getByRole("heading", { name: "h" })).toBeTruthy();
    expect(within(head as HTMLElement).getByRole("tab", { name: "Tasks" })).toBeTruthy();
    expect(head.contains(screen.getByLabelText("Total tasks for 25"))).toBe(false);
    expect(screen.getAllByRole("button", { name: "Save" })).toHaveLength(1);

    set("Total tasks for 25", "6");
    expect(bar.getByText(/Save replaces every task row with 6 generated rows/)).toBeTruthy();
    expect(status()).toContain("Unsaved changes");
    expect(bar.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false);
  });

  it("shows how many problems there are, with a link to the list", async () => {
    backend({ "h.csv": taskFile([task()]) });
    await openFile("h.csv");
    fireEvent.click(screen.getByLabelText("Distribute Input evenly"));
    set("Input 1 %", "40");
    const bar = within(screen.getByRole("toolbar", { name: "Task file actions" }));
    const link = bar.getByRole("button", { name: "1 problem to fix" });
    const list = screen.getByRole("list", { name: "Problems" });
    const scrolled = vi.fn();
    list.scrollIntoView = scrolled;
    fireEvent.click(link);
    expect(scrolled).toHaveBeenCalled();
    expect(document.querySelector(".task-head")!.contains(list)).toBe(false);
    // First thing in the builder, above the profile groups, not at the bottom.
    const builder = document.querySelector(".task-builder")!;
    expect(builder.firstElementChild).toBe(list);
    expect(list.compareDocumentPosition(screen.getByRole("button", { name: "Save" }))).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
    expect(bar.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
  });
});

describe("task builder: unsaved edits stay until saved or discarded", () => {
  const changes = () => within(screen.getByRole("region", { name: "Unsaved changes" }));
  const changeItems = () => changes().queryAllByRole("button").filter((b) => b.classList.contains("change-item"));
  const fileList = () => within(screen.getByRole("region", { name: "Files" }));

  async function reopen(name: string) {
    fireEvent.click(btn("← All task files"));
    await screen.findByRole("heading", { name: "Task files" });
    fireEvent.click(fileList().getByRole("button", { name: fileItem(name) }));
    await screen.findByRole("heading", { name });
    await waitFor(() => expect(screen.getByLabelText("Total tasks for 25")).toBeTruthy());
  }

  it("leaving the file and coming back keeps the edits, which count as unsaved changes", async () => {
    const { saves } = backend({ "p.csv": taskFile([task({ name: "1" }), task({ name: "1", input: "cards" })]) });
    await openFile("p.csv");
    set("Total tasks for 25", "6");
    fireEvent.click(btn("Splits for input 2"));
    set("Site for input 2 1", "shop.topps.com");
    // Listed like any unsaved file: the Changes panel and the file list's dot.
    await waitFor(() => expect(changeItems().map((b) => b.textContent)).toEqual(["M task/p"]));
    expect(fileList().getByRole("button", { name: fileItem("p") }).querySelector(".modified-dot")).toBeTruthy();

    await reopen("p");
    expect(field("Total tasks for 25").value).toBe("6");
    fireEvent.click(btn("Splits for input 2"));
    expect((screen.getByLabelText("Site for input 2 1") as HTMLSelectElement).value).toBe("shop.topps.com");
    expect(status()).toContain("Unsaved changes");
    expect(table("Profile Groups")).toEqual([["25", "2", "6", "100%"]]);
    expect(saves()).toHaveLength(0);
  });

  it("switching to Raw rows and back keeps them", async () => {
    backend({ "p.csv": taskFile([task()]) });
    await openFile("p.csv");
    set("Total tasks for 25", "9");
    tab("Raw rows");
    await screen.findByLabelText("Row 1 profileGroup");
    tab("Tasks");
    await waitFor(() => expect(field("Total tasks for 25").value).toBe("9"));
    expect(status()).toContain("Unsaved changes");
  });

  it("a plan with problems is kept too, and can't be saved", async () => {
    const { saves } = backend({ "p.csv": taskFile([task()]) });
    await openFile("p.csv");
    fireEvent.click(screen.getByLabelText("Distribute Input evenly"));
    set("Input 1 %", "40");
    await waitFor(() => expect(changeItems()).toHaveLength(1));
    // Marked as having errors in the Changes panel.
    expect(changeItems()[0].classList.contains("invalid")).toBe(true);
    await reopen("p");
    expect(field("Input 1 %").value).toBe("40");
    expect(btn("Save").disabled).toBe(true);
    fireEvent.click(changes().getByRole("button", { name: "Save all" }));
    await waitFor(() => expect(changes().getByText(/p: has errors, fix them first/)).toBeTruthy());
    expect(saves()).toHaveLength(0);
  });

  it("Save all writes them, with the builder's rows", async () => {
    const { disk, saves } = backend({ "p.csv": taskFile([task({ name: "1" })]) });
    await openFile("p.csv");
    set("Total tasks for 25", "3");
    fireEvent.click(btn("← All task files"));
    await screen.findByRole("heading", { name: "Task files" });
    fireEvent.click(changes().getByRole("button", { name: "Save all" }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    const rows = disk.get(`${ROOT}\\task\\p.csv`)!.split("\n").slice(1, -1);
    expect(rows.map((r) => r.split(",")[C.profileName])).toEqual(["1", "2", "3"]);
    await waitFor(() => expect(changeItems()).toHaveLength(0));
    // Reopened, the builder shows the saved plan, with nothing unsaved.
    fireEvent.click(fileList().getByRole("button", { name: fileItem("p") }));
    await screen.findByRole("heading", { name: "p" });
    await waitFor(() => expect(field("Total tasks for 25").value).toBe("3"));
    expect(status()).not.toContain("Unsaved changes");
  });

  it("Discard changes drops them for good", async () => {
    backend({ "p.csv": taskFile([task()]) });
    await openFile("p.csv");
    set("Total tasks for 25", "9");
    fireEvent.click(btn("Discard changes"));
    await waitFor(() => expect(field("Total tasks for 25").value).toBe("3"));
    await waitFor(() => expect(changeItems()).toHaveLength(0));
    await reopen("p");
    expect(field("Total tasks for 25").value).toBe("3");
  });

  it("closing the app asks about them: Discard drops them, Save all writes them", async () => {
    let onClose: () => Promise<boolean> = async () => true;
    vi.mocked(guardWindowClose).mockImplementation(async (fn) => {
      onClose = fn;
      return () => {};
    });
    const { saves } = backend({ "p.csv": taskFile([task()]) });
    await openFile("p.csv");
    set("Total tasks for 25", "9");
    await waitFor(() => expect(changeItems()).toHaveLength(1));

    vi.mocked(askSaveDiscardCancel).mockResolvedValueOnce("cancel");
    expect(await onClose()).toBe(false);
    expect(vi.mocked(askSaveDiscardCancel).mock.calls[0][0]).toContain("p");
    expect(field("Total tasks for 25").value).toBe("9");

    vi.mocked(askSaveDiscardCancel).mockResolvedValueOnce("save");
    expect(await onClose()).toBe(true);
    expect(saves()).toHaveLength(1);
    expect(showMessage).not.toHaveBeenCalled();

    set("Total tasks for 25", "6");
    await waitFor(() => expect(changeItems()).toHaveLength(1));
    vi.mocked(askSaveDiscardCancel).mockResolvedValueOnce("discard");
    expect(await onClose()).toBe(true);
    expect(saves()).toHaveLength(1);
    await waitFor(() => expect(changeItems()).toHaveLength(0));
  });
});

describe("site notes", () => {
  const stored = (text: string, id = "1", updatedAt: number | null = null) => ({ id, text, updatedAt });

  it("shows a dated note per entry, several per site, saved on their own", async () => {
    vi.mocked(getSiteNotes).mockResolvedValue({ "kith.com": [stored("Can drop late")] });
    backend({ "n.csv": taskFile([task(), task({ site: "shop.topps.com" })]) });
    await openFile("n.csv");
    const note = (await screen.findByLabelText("Note 1 for kith.com")) as HTMLTextAreaElement;
    expect(note.value).toBe("Can drop late");
    expect(screen.getByText("No date")).toBeTruthy();
    // Focusing without changing the text doesn't date it.
    fireEvent.focus(note);
    expect(screen.getByText("No date")).toBeTruthy();
    fireEvent.click(btn("Add note for kith.com"));
    const added = screen.getByLabelText("Note 1 for kith.com") as HTMLTextAreaElement;
    expect(document.activeElement).toBe(added);
    expect(added.value).toBe("");
    fireEvent.change(added, { target: { value: "Newer" } });
    await waitFor(() => expect(setSiteNotes).toHaveBeenCalled());
    const saved = vi.mocked(setSiteNotes).mock.calls.slice(-1)[0][0];
    expect(saved["kith.com"].map((n) => n.text)).toEqual(["Newer", "Can drop late"]);
    expect(typeof saved["kith.com"][0].updatedAt).toBe("number");
    expect(status()).not.toMatch(/Unsaved/);
  });

  it("editing a note dates only that note and doesn't reorder", async () => {
    vi.mocked(getSiteNotes).mockResolvedValue({
      "kith.com": [stored("Newer", "2", 200), stored("Older", "1", 100)],
    });
    backend({ "n.csv": taskFile([task()]) });
    await openFile("n.csv");
    const older = (await screen.findByLabelText("Note 2 for kith.com")) as HTMLTextAreaElement;
    fireEvent.change(older, { target: { value: "Older, edited" } });
    await waitFor(() => expect(setSiteNotes).toHaveBeenCalled());
    const saved = vi.mocked(setSiteNotes).mock.calls.slice(-1)[0][0]["kith.com"];
    expect(saved.map((n) => n.id)).toEqual(["2", "1"]);
    expect(saved[0].updatedAt).toBe(200);
    expect(saved[1].text).toBe("Older, edited");
    expect(saved[1].updatedAt).toBeGreaterThan(100);
  });

  it("asks before deleting a note with text; empty notes go on blur and are never saved", async () => {
    vi.mocked(getSiteNotes).mockResolvedValue({ "kith.com": [stored("Keep?")] });
    backend({ "n.csv": taskFile([task()]) });
    await openFile("n.csv");
    await screen.findByLabelText("Note 1 for kith.com");
    vi.mocked(confirmAction).mockResolvedValueOnce(false);
    fireEvent.click(btn("Delete note 1 for kith.com"));
    await waitFor(() => expect(confirmAction).toHaveBeenCalled());
    expect(screen.queryByLabelText("Note 1 for kith.com")).toBeTruthy();
    fireEvent.click(btn("Delete note 1 for kith.com"));
    await waitFor(() => expect(screen.queryByLabelText("Note 1 for kith.com")).toBeNull());
    await waitFor(() => expect(setSiteNotes).toHaveBeenLastCalledWith({}));
    fireEvent.click(btn("Add note for kith.com"));
    fireEvent.blur(screen.getByLabelText("Note 1 for kith.com"));
    expect(screen.queryByLabelText("Note 1 for kith.com")).toBeNull();
  });
});
