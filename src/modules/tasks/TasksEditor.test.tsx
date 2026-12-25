import { fileItem } from "../../test/fileList";
import { optionLabels, pickOption } from "../../test/pickOption";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import { confirmAction } from "../../lib/dialogs";
import { getMakebotPath, getSiteNotes, getSites, setSiteNotes, setSites } from "../../lib/settings";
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

const cell = (n: number, field: string) => screen.getByLabelText(`Row ${n} ${field}`) as HTMLInputElement;
const td = (n: number, field: string) => cell(n, field).closest("td")!;
const type = (n: number, field: string, value: string) =>
  cell(n, field).getAttribute("role") === "combobox"
    ? pickOption(cell(n, field), value)
    : fireEvent.change(cell(n, field), { target: { value } });
const btn = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const status = () => screen.getByRole("status").textContent ?? "";
const options = (el: HTMLElement) => optionLabels(el);
const extra = (n: number, header: string) => screen.getByLabelText(`Row ${n} ${header}`);

async function openTasks() {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Tasks" }));
  await screen.findByRole("heading", { name: "Task files" });
}

async function openTaskFile(name = "t.csv") {
  await openTasks();
  fireEvent.click(await screen.findByRole("button", { name: fileItem(name) }));
  await screen.findByRole("heading", { name: name.replace(/\.\w+$/, "") });
  // Task files open on their summary; the grid is under "Raw rows".
  fireEvent.click(screen.getByRole("tab", { name: "Raw rows" }));
  await screen.findByLabelText("Row 1 profileGroup");
  // Wait until links to the other folders are known.
  await waitFor(() => expect(options(cell(1, "profileGroup"))).toContain("25"));
}

describe("task overview", () => {
  it("lists task files with rows, tasks and status, and the totals", async () => {
    backend({
      "a.csv": taskFile([task(), task({ name: "2" })]),
      "b.csv": taskFile([task({ group: "topps" })]),
    });
    await openTasks();
    await waitFor(() =>
      expect(screen.getByText(/in total/).textContent).toBe("2 task files · 3 rows · 4 tasks (+1 unknown) in total"),
    );
    const row = (name: string) =>
      within(screen.getAllByRole("table")[0])
        .getAllByRole("row")
        .find((r) => r.querySelector("td button")?.textContent === name)!;
    const cells = (name: string) => [...row(name).querySelectorAll("td")].map((t) => t.textContent);
    expect(cells("a").slice(1, 4)).toEqual(["2", "4 tasks", "OK"]);
    expect(cells("b").slice(1, 4)).toEqual(["1", "0 tasks (+1 unknown)", "1 error"]);
    expect(row("b").className).toBe("invalid");
  });

  it("finds tasks by any field and opens the match", async () => {
    backend({ "a.csv": taskFile([task(), task({ site: "shop.topps.com", input: "cards" })]) });
    await openTasks();
    fireEvent.change(screen.getByLabelText("Find in any field"), { target: { value: "TOPPS" } });
    const matches = screen.getByRole("table", { name: "Matches" });
    const rows = within(matches)
      .getAllByRole("row")
      .slice(1)
      .map((r) => [...r.querySelectorAll("td")].map((t) => t.textContent));
    expect(rows).toEqual([["shop.topps.com", "a", "2", "site"]]);
    fireEvent.click(within(matches).getByRole("button", { name: "shop.topps.com" }));
    await screen.findByRole("heading", { name: "a" });
    await waitFor(() => expect(status()).toContain("1 selected"));
  });
});

describe("automatic fixes", () => {
  it("cleans input spaces and joins broken lines silently; the joined line is an unsaved change", async () => {
    const text =
      `${H}\n${task({ input: "12345678901234 12345678901234 " })}\n` +
      `25,ALL,wealth,example,"box logo -tee\n",random,random,kith.com,preload,1,3000\n`;
    const { disk, saves } = backend({ "t.csv": text });
    await openTaskFile();
    expect(cell(1, "input").value).toBe("12345678901234 12345678901234");
    expect(cell(2, "input").value).toBe("box logo -tee");
    // Not marked per cell…
    expect(td(1, "input").className).not.toContain("changed");
    expect(cell(2, "profileGroup").closest("tr")!.className).not.toContain("new-row");
    // …but the file needs saving.
    expect(status()).toContain("Unsaved changes");
    expect(screen.getByRole("button", { name: fileItem("t") }).textContent).toContain("●");
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(disk.get(`${ROOT}\\task\\t.csv`)).toBe(
      taskFile([task({ input: "12345678901234 12345678901234" }), task({ input: "box logo -tee" })]),
    );
  });

  it("input spaces alone are cleaned quietly: no unsaved changes, written with the next save", async () => {
    const text = `${H}\n${task({ input: "  hoodie  black " })}\n${task({ input: "tee" })}\n`;
    const { disk, saves } = backend({ "t.csv": text });
    await openTaskFile();
    expect(cell(1, "input").value).toBe("hoodie black");
    expect(status()).not.toContain("Unsaved changes");
    expect(screen.getByRole("button", { name: fileItem("t") }).textContent).not.toContain("●");
    expect(btn("Save").disabled).toBe(true);
    // An edit makes it dirty; discarding it leaves only the quiet fix again.
    type(2, "delay", "4500");
    expect(status()).toContain("Unsaved changes");
    fireEvent.click(btn("Discard changes"));
    await waitFor(() => expect(status()).not.toContain("Unsaved changes"));
    expect(saves()).toHaveLength(0);
    // Saving another edit writes the cleanup too.
    type(2, "delay", "4500");
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(disk.get(`${ROOT}\\task\\t.csv`)).toBe(
      taskFile([task({ input: "hoodie black" }), task({ input: "tee", delay: "4500" })]),
    );
    expect(status()).not.toContain("Unsaved changes");
  });

  it("a clean file opens without unsaved changes", async () => {
    backend({ "t.csv": taskFile([task()]) });
    await openTaskFile();
    expect(status()).not.toContain("Unsaved changes");
  });
});

describe("task cells", () => {
  it("group dropdowns list the files in each folder", async () => {
    backend({ "t.csv": taskFile([task()]) });
    await openTaskFile();
    expect(options(cell(1, "profileGroup"))).toEqual(["5", "25"]);
    expect(options(cell(1, "proxyGroup"))).toEqual(["us", "wealth"]);
    expect(options(cell(1, "accountGroup"))).toEqual(["example"]);
  });

  it("profileName offers ALL and the group's profiles, and is disabled without a group", async () => {
    backend({ "t.csv": taskFile([task(), task({ group: "", name: "" })]) });
    await openTaskFile();
    expect(options(cell(1, "profileName"))).toEqual(["ALL", "1", "2", "3"]);
    expect(cell(2, "profileName").disabled).toBe(true);
    type(2, "profileGroup", "5");
    expect(cell(2, "profileName").disabled).toBe(false);
    expect(cell(2, "profileName").value).toBe("ALL");
    expect(options(cell(2, "profileName"))).toEqual(["ALL", "7"]);
  });

  it("changing the group keeps ALL, and resets a name the new group doesn't have", async () => {
    backend({ "t.csv": taskFile([task({ name: "2" })]) });
    await openTaskFile();
    type(1, "profileGroup", "5");
    expect(cell(1, "profileName").value).toBe("ALL");
    expect(cell(1, "profileName").title).toBe("Was: 2");
  });

  it("flags links that don't exist", async () => {
    backend({ "t.csv": taskFile([task({ group: "topps", site: "nowhere.com", mode: "preloadturbo" }), task({ name: "9" })]) });
    await openTaskFile();
    expect(cell(1, "profileGroup").title).toBe("profileGroup isn't an existing profile group");
    expect(cell(1, "site").title).toBe("site isn't in the site list");
    expect(cell(1, "mode").title).toBe("mode has parts that aren't known modes");
    expect(cell(2, "profileName").title).toBe("profileName isn't a profile in 25");
    expect(btn("Save").disabled).toBe(true);
  });

  it("follows unsaved profile edits: new names and counts", async () => {
    backend({ "t.csv": taskFile([task()]) });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Profiles" }));
    fireEvent.click(await screen.findByRole("button", { name: fileItem("25") }));
    await screen.findByLabelText("Row 1 profileName");
    fireEvent.click(btn("Add row"));
    fireEvent.click(btn("Tasks"));
    fireEvent.click(await screen.findByRole("button", { name: fileItem("t") }));
    await screen.findByLabelText("Row 1 profileGroup");
    await waitFor(() => expect(options(cell(1, "profileName"))).toEqual(["ALL", "1", "2", "3", "4"]));
    expect(extra(1, "tasks").textContent).toBe("4");
  });

  it("input, size, color, mode, cartQuantity and delay are plain text boxes showing the raw value", async () => {
    const values = { input: "box logo -tee", size: "random", color: "Black&Blue", mode: "preloadwait", qty: "2", delay: "4500" };
    backend({ "t.csv": taskFile([task(values)]) });
    await openTaskFile();
    const fields = ["input", "size", "color", "mode", "cartQuantity", "delay"];
    for (const f of fields) {
      expect(cell(1, f).tagName).toBe("INPUT");
      expect(cell(1, f).type).toBe("text");
      expect(cell(1, f).className).toBe("cell");
      expect(td(1, f).className).toBe(`cell-td cell-${f}`);
      expect(td(1, f).textContent).toBe("");
      expect(td(1, f).children).toHaveLength(1);
    }
    expect(fields.map((f) => cell(1, f).value)).toEqual(["box logo -tee", "random", "Black&Blue", "preloadwait", "2", "4500"]);
  });

  it("a value that isn't valid is shown as typed, with its error", async () => {
    backend({ "t.csv": taskFile([task({ mode: "preloadx", delay: "3s" })]) });
    await openTaskFile();
    expect(cell(1, "mode").value).toBe("preloadx");
    expect(cell(1, "mode").title).toBe("mode has parts that aren't known modes");
    expect(cell(1, "delay").value).toBe("3s");
    type(1, "cartQuantity", "0");
    expect(cell(1, "cartQuantity").value).toBe("0");
    expect(cell(1, "cartQuantity").title).toBe("cartQuantity must be a whole number, 1 or more\nWas: 1");
  });

  it("the input keeps its text while edited; leaving cleans the spaces", async () => {
    backend({ "t.csv": taskFile([task({ input: "box logo -tee" })]) });
    await openTaskFile();
    fireEvent.focus(cell(1, "input"));
    type(1, "input", "  hoodie   -shirt  ");
    expect(cell(1, "input").value).toBe("  hoodie   -shirt  ");
    fireEvent.blur(cell(1, "input"));
    expect(cell(1, "input").value).toBe("hoodie -shirt");
  });

  it("an edited mode is saved as typed", async () => {
    const { disk } = backend({ "t.csv": taskFile([task({ mode: "preload" })]) });
    await openTaskFile();
    type(1, "mode", "stuckwait");
    expect(cell(1, "mode").title).toBe("Was: preload");
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(disk.get(`${ROOT}\\task\\t.csv`)).toBe(taskFile([task({ mode: "stuckwait" })])));
  });

  it("bulk edit shows the typed value as text", async () => {
    backend({ "t.csv": taskFile([task()]) });
    await openTaskFile();
    const panel = screen.getByRole("region", { name: "Bulk edit" });
    for (const f of ["input", "mode", "delay"]) {
      pickOption(within(panel).getByRole("combobox", { name: /Field/ }), f);
      const input = within(panel).getByLabelText("New value") as HTMLInputElement;
      expect(input.type).toBe("text");
      fireEvent.change(input, { target: { value: "box logo" } });
      expect(input.value).toBe("box logo");
    }
  });

  it("shows tasks per row and in total", async () => {
    backend({ "t.csv": taskFile([task(), task({ name: "2" }), task({ group: "5" }), task({ group: "gone" })]) });
    await openTaskFile();
    expect([1, 2, 3, 4].map((n) => extra(n, "tasks").textContent)).toEqual(["3", "1", "1", "?"]);
    expect(screen.getByText(/rows ·/).textContent).toContain("4 rows · 5 tasks (+1 unknown)");
  });
});

describe("sites", () => {
  it("'Add site…' adds a site to the list and the cell", async () => {
    backend({ "t.csv": taskFile([task()]) });
    await openTaskFile();
    expect(options(cell(1, "site"))).toEqual(["kith.com", "shop.topps.com", "Add site…"]);
    pickOption(cell(1, "site"), "Add site…");
    const panel = screen.getByRole("region", { name: "New site" });
    fireEvent.change(within(panel).getByRole("textbox"), { target: { value: "  new.shop  " } });
    fireEvent.click(within(panel).getByRole("button", { name: "Add" }));
    expect(cell(1, "site").value).toBe("new.shop");
    expect(setSites).toHaveBeenLastCalledWith(["kith.com", "shop.topps.com", "new.shop"]);
    await waitFor(() => expect(cell(1, "site").title).toBe("Was: kith.com"));
  });

  it("the first time, the site list is seeded from the task files", async () => {
    vi.mocked(getSites).mockResolvedValue(null);
    backend({ "a.csv": taskFile([task({ site: "kith.com" }), task({ site: "a.com" })]), "b.csv": taskFile([task({ site: "b.com" })]) });
    await openTasks();
    await waitFor(() => expect(setSites).toHaveBeenCalledWith(["a.com", "b.com", "kith.com"]));
  });

  it("renaming a site in Settings changes and saves it in every task file", async () => {
    const { disk } = backend({
      "a.csv": taskFile([task(), task({ site: "shop.topps.com" })]),
      "b.csv": taskFile([task()]),
    });
    await openTasks();
    fireEvent.click(btn("Settings"));
    const sites = screen.getByRole("region", { name: "Sites" });
    await waitFor(() => expect(within(sites).getByText("2 tasks in 2 files")).toBeTruthy());
    fireEvent.click(within(sites).getByRole("button", { name: "Rename kith.com" }));
    fireEvent.change(within(sites).getByLabelText("New name for kith.com"), { target: { value: "eu.kith.com" } });
    fireEvent.click(within(sites).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(within(sites).getByText(/Renamed kith.com to eu.kith.com. Saved 2 files./)).toBeTruthy());
    expect(confirmAction).toHaveBeenCalledWith(expect.stringContaining("2 tasks in 2 files"), "Rename site");
    expect(disk.get(`${ROOT}\\task\\a.csv`)).toBe(taskFile([task({ site: "eu.kith.com" }), task({ site: "shop.topps.com" })]));
    expect(disk.get(`${ROOT}\\task\\b.csv`)).toBe(taskFile([task({ site: "eu.kith.com" })]));
    expect(setSites).toHaveBeenLastCalledWith(["eu.kith.com", "shop.topps.com"]);
  });

  it("renaming a site moves its notes and keeps those already under the new name", async () => {
    vi.mocked(getSiteNotes).mockResolvedValue({
      "kith.com": [{ id: "1", text: "Late drops", updatedAt: 5 }],
      "shop.topps.com": [{ id: "2", text: "Keep me", updatedAt: 9 }],
    });
    backend({ "a.csv": taskFile([task()]) });
    await openTasks();
    fireEvent.click(btn("Settings"));
    const sites = screen.getByRole("region", { name: "Sites" });
    fireEvent.click(within(sites).getByRole("button", { name: "Rename kith.com" }));
    fireEvent.change(within(sites).getByLabelText("New name for kith.com"), { target: { value: "eu.kith.com" } });
    fireEvent.click(within(sites).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(setSiteNotes).toHaveBeenLastCalledWith({
        "eu.kith.com": [{ id: "1", text: "Late drops", updatedAt: 5 }],
        "shop.topps.com": [{ id: "2", text: "Keep me", updatedAt: 9 }],
      }),
    );
  });

  it("a file with other unsaved changes gets the rename added to them, not saved", async () => {
    const { disk } = backend({ "a.csv": taskFile([task()]) });
    await openTaskFile("a.csv");
    type(1, "delay", "4500");
    fireEvent.click(btn("Settings"));
    const sites = screen.getByRole("region", { name: "Sites" });
    fireEvent.click(within(sites).getByRole("button", { name: "Rename kith.com" }));
    fireEvent.change(within(sites).getByLabelText("New name for kith.com"), { target: { value: "eu.kith.com" } });
    fireEvent.click(within(sites).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(within(sites).getByText(/Not saved yet: a \(it has other unsaved changes\)/)).toBeTruthy());
    expect(disk.get(`${ROOT}\\task\\a.csv`)).toBe(taskFile([task()]));
    fireEvent.click(btn("Tasks"));
    await screen.findByLabelText("Row 1 site");
    expect(cell(1, "site").value).toBe("eu.kith.com");
    expect(cell(1, "delay").value).toBe("4500");
  });

  it("cancelling the rename changes nothing", async () => {
    const { disk } = backend({ "a.csv": taskFile([task()]) });
    await openTasks();
    vi.mocked(confirmAction).mockResolvedValueOnce(false);
    fireEvent.click(btn("Settings"));
    const sites = screen.getByRole("region", { name: "Sites" });
    fireEvent.click(within(sites).getByRole("button", { name: "Rename kith.com" }));
    fireEvent.change(within(sites).getByLabelText("New name for kith.com"), { target: { value: "x.com" } });
    fireEvent.click(within(sites).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(confirmAction).toHaveBeenCalled());
    expect(disk.get(`${ROOT}\\task\\a.csv`)).toBe(taskFile([task()]));
    expect(setSites).not.toHaveBeenCalled();
  });

  it("removing a site that tasks use makes them show an error", async () => {
    backend({ "a.csv": taskFile([task()]) });
    await openTasks();
    fireEvent.click(btn("Settings"));
    const sites = screen.getByRole("region", { name: "Sites" });
    await waitFor(() => expect(within(sites).getByText("1 task in 1 file")).toBeTruthy());
    fireEvent.click(within(sites).getByRole("button", { name: "Remove kith.com" }));
    await waitFor(() => expect(setSites).toHaveBeenLastCalledWith(["shop.topps.com"]));
    expect(confirmAction).toHaveBeenCalledWith(expect.stringContaining("1 task in 1 file still use it"), "Remove site");
    fireEvent.click(btn("Tasks"));
    fireEvent.click(await screen.findByRole("button", { name: fileItem("a") }));
    await screen.findByLabelText("Row 1 site");
    await waitFor(() => expect(cell(1, "site").title).toBe("site isn't in the site list"));
  });
});

describe("editing task files", () => {
  it("saves an edit with LF line endings, changing only that value", async () => {
    const text = taskFile([task(), task({ input: "hoodie" })]);
    const { disk } = backend({ "t.csv": text });
    await openTaskFile();
    type(2, "delay", "4500");
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(status()).toContain("Saved."));
    expect(disk.get(`${ROOT}\\task\\t.csv`)).toBe(text.replace(`hoodie,random,random,kith.com,preload,1,3000`, `hoodie,random,random,kith.com,preload,1,4500`));
  });

  it("templates copy the row as-is (tasks have no names)", async () => {
    const { disk } = backend({ "t.csv": taskFile([task()]) });
    await openTaskFile();
    fireEvent.click(btn("From template"));
    fireEvent.click(screen.getByRole("rowheader", { name: "Row 1" }));
    const panel = screen.getByRole("region", { name: "Create from template" });
    expect(within(panel).getByText("Template: row 1")).toBeTruthy();
    fireEvent.change(within(panel).getByLabelText("How many"), { target: { value: "2" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Create 2 rows" }));
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(disk.get(`${ROOT}\\task\\t.csv`)).toBe(taskFile([task(), task(), task()])));
  });

  it("new rows start with random size/color, 1 and 3000, and need the rest filled in", async () => {
    backend({ "t.csv": taskFile([task()]) });
    await openTaskFile();
    fireEvent.click(btn("Add row"));
    expect(["size", "color", "cartQuantity", "delay"].map((f) => cell(2, f).value)).toEqual(["random", "random", "1", "3000"]);
    await waitFor(() => expect(document.activeElement).toBe(cell(2, "profileGroup")));
    expect(btn("Save").disabled).toBe(true);
  });

  it("moves tasks to another task file", async () => {
    const { disk } = backend({ "a.csv": taskFile([task(), task({ input: "x" })]), "b.csv": taskFile([task({ input: "y" })]) });
    await openTaskFile("a.csv");
    fireEvent.click(screen.getByRole("rowheader", { name: "Row 2" }));
    fireEvent.click(btn("Move / copy to task file"));
    const panel = screen.getByRole("region", { name: "Move or copy to task file" });
    pickOption(within(panel).getByRole("combobox"), `${ROOT}\\task\\b.csv`);
    fireEvent.click(within(panel).getByRole("button", { name: /^Move/ }));
    expect(status()).toContain("Moved 1 task to b (not saved yet).");
    const changes = screen.getByRole("region", { name: "Unsaved changes" });
    expect(within(changes).getAllByRole("button", { name: /task\// }).map((b) => b.textContent)).toEqual([
      "M task/a",
      "M task/b",
    ]);
    fireEvent.click(within(changes).getByRole("button", { name: "Save all" }));
    await within(changes).findByText("Saved 2 files.");
    expect(disk.get(`${ROOT}\\task\\a.csv`)).toBe(taskFile([task()]));
    expect(disk.get(`${ROOT}\\task\\b.csv`)).toBe(taskFile([task({ input: "y" }), task({ input: "x" })]));
  });

  it("creates a new task file with the header and LF", async () => {
    const { disk } = backend({});
    await openTasks();
    fireEvent.change(screen.getByRole("textbox", { name: /New task file/ }), { target: { value: "drop" } });
    fireEvent.click(btn("Create"));
    await screen.findByRole("heading", { name: "drop" });
    expect(disk.get(`${ROOT}\\task\\drop.csv`)).toBe(`${H}\n`);
  });
});
