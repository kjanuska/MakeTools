import { fileItem } from "../test/fileList";
import { mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { confirmAction, showMessage } from "../lib/dialogs";
import type { FileEntry } from "../lib/fs";
import { getMakebotPath, getSites } from "../lib/settings";
import { guardWindowClose } from "../lib/window";
import { PROFILE_HEADER } from "../lib/formats/profiles";
import { profile, task, taskFile } from "../modules/tasks/testing";

vi.mock("../lib/settings", () => ({
  getMakebotPath: vi.fn(),
  setMakebotPath: vi.fn(),
  getShortcutOverrides: vi.fn(async () => ({})),
  setShortcutOverrides: vi.fn(async () => {}),
  getSites: vi.fn(),
  getSiteNotes: vi.fn(async () => ({})),
  getReleases: vi.fn(async () => []),
  setReleases: vi.fn(async () => {}),
  setSiteNotes: vi.fn(async () => {}),
  setSites: vi.fn(async () => {}),
  getLogsPath: vi.fn(async () => null),
  setLogsPath: vi.fn(async () => {}),
}));
vi.mock("../lib/dialogs", () => ({
  pickFolder: vi.fn(),
  confirmAction: vi.fn(),
  askSaveDiscardCancel: vi.fn(),
  showMessage: vi.fn(),
}));
vi.mock("../lib/window", () => ({ guardWindowClose: vi.fn(), appReady: vi.fn(async () => {}) }));

const ROOT = "C:\\Makebot";
const P = (name: string) => `${ROOT}\\proxy\\${name}`;
const A = "res.example.net:8000:user1:pa55";
const B = "10.0.0.2:3128";

let disk: Map<string, string>;
let writes: { cmd: string; args: Record<string, string> }[];

/** Proxy files, task files, and other files by folder\\name (e.g. "profile\\25.csv"). */
function backend(files: Record<string, string>, tasks: Record<string, string> = {}, others: Record<string, string> = {}) {
  disk = new Map([
    ...Object.entries(files).map(([n, t]): [string, string] => [P(n), t]),
    ...Object.entries(tasks).map(([n, t]): [string, string] => [`${ROOT}\\task\\${n}`, t]),
    ...Object.entries(others).map(([n, t]): [string, string] => [`${ROOT}\\${n}`, t]),
  ]);
  writes = [];
  mockIPC((cmd, a) => {
    const args = a as Record<string, string>;
    switch (cmd) {
      case "list_files":
        return [...disk.keys()]
          .filter((p) => p.startsWith(args.dir + "\\") && p.endsWith("." + args.extension))
          .sort()
          .map((path): FileEntry => ({ name: path.slice(args.dir.length + 1), path, size: disk.get(path)!.length, modifiedMs: 1 }));
      case "read_text":
        if (!disk.has(args.path)) throw "The system cannot find the file specified. (os error 2)";
        return { text: disk.get(args.path)!, lineEnding: "crlf", hasBom: false };
      case "save_text":
        writes.push({ cmd, args });
        disk.set(args.path, args.text);
        return null;
      case "create_file":
        writes.push({ cmd, args });
        if (disk.has(args.path)) throw "The file exists. (os error 80)";
        disk.set(args.path, args.text);
        return null;
      case "rename_file":
        writes.push({ cmd, args });
        if (disk.has(args.to)) throw "The file exists. (os error 80)";
        disk.set(args.to, disk.get(args.from)!);
        disk.delete(args.from);
        return null;
      case "delete_file":
        writes.push({ cmd, args });
        disk.delete(args.path);
        return null;
      case "list_backups":
        return [];
      default:
        throw `unexpected command ${cmd}`;
    }
  });
}

beforeEach(() => {
  vi.mocked(getMakebotPath).mockResolvedValue(ROOT);
  vi.mocked(guardWindowClose).mockResolvedValue(() => {});
  vi.mocked(confirmAction).mockReset().mockResolvedValue(true);
  vi.mocked(showMessage).mockReset();
  vi.mocked(getSites).mockResolvedValue([]);
});

const files = () => within(screen.getByRole("region", { name: "Files" }));
const fileButton = (name: string) => files().getByRole("button", { name: fileItem(name) });
const fileNames = () =>
  files()
    .queryAllByRole("button")
    .filter((b) => b.classList.contains("file-item"))
    .map((b) => b.querySelector("span")!.firstChild!.textContent);
const menuItem = (name: string) => screen.getByRole("menuitem", { name }) as HTMLButtonElement;
const lastConfirm = () => vi.mocked(confirmAction).mock.calls[vi.mocked(confirmAction).mock.calls.length - 1][0];

async function showProxies() {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Proxies" }));
  await waitFor(() => expect(fileNames().length).toBeGreaterThan(0));
}

function rightClick(name: string) {
  fireEvent.contextMenu(fileButton(name), { clientX: 30, clientY: 40 });
  return screen.getByRole("menu", { name: name.replace(/\.\w+$/, "") });
}

describe("proxy file right-click menu", () => {
  it("has Duplicate, Rename… and Delete…", async () => {
    backend({ "wealth.txt": A });
    await showProxies();
    const menu = rightClick("wealth.txt");
    expect(within(menu).getAllByRole("menuitem").map((b) => b.textContent)).toEqual([
      "Duplicate",
      "Rename…",
      "Delete…",
    ]);
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("every module's files have it", async () => {
    backend({ "wealth.txt": A }, { "t.csv": taskFile([task()]) }, {
      "account\\example.txt": "a@example.com:pw\r\n",
      "profile\\25.csv": `${PROFILE_HEADER}\r\n${profile("1")}\r\n`,
    });
    render(<App />);
    for (const [module, file] of [
      ["Accounts", "example.txt"],
      ["Profiles", "25.csv"],
      ["Proxies", "wealth.txt"],
      ["Tasks", "t.csv"],
    ]) {
      fireEvent.click(await screen.findByRole("button", { name: module }));
      await files().findByRole("button", { name: fileItem(file) });
      const menu = rightClick(file);
      expect(within(menu).getAllByRole("menuitem").map((b) => b.textContent)).toEqual(["Duplicate", "Rename…", "Delete…"]);
      fireEvent.keyDown(menu, { key: "Escape" });
    }
  });

  it("is disabled while the file has unsaved changes", async () => {
    backend({ "wealth.txt": `${A}\r\n${B}` });
    await showProxies();
    fireEvent.click(fileButton("wealth.txt"));
    await screen.findByRole("textbox", { name: "Proxy list" });
    fireEvent.click(screen.getByRole("button", { name: "Shuffle" }));
    rightClick("wealth.txt");
    expect(screen.getByText("Save or discard its changes first.")).toBeTruthy();
    expect(["Duplicate", "Rename…", "Delete…"].map((n) => menuItem(n).disabled)).toEqual([true, true, true]);
  });
});

describe("file search", () => {
  const search = () => files().getByRole("searchbox", { name: "Search files" }) as HTMLInputElement;

  it("filters by name ignoring case and spaces, clears, says when nothing matches", async () => {
    backend({ "Wealth.txt": A, "other.txt": B });
    await showProxies();
    fireEvent.change(search(), { target: { value: "  WEAL " } });
    expect(fileNames()).toEqual(["Wealth"]);
    fireEvent.change(search(), { target: { value: "zzz" } });
    expect(fileNames()).toEqual([]);
    expect(files().getByText("No files match.")).toBeTruthy();
    fireEvent.change(search(), { target: { value: "" } });
    expect(fileNames()).toEqual(["Wealth", "other"]);
  });

  it("clears when switching tabs", async () => {
    backend({ "wealth.txt": A }, {}, { "profile\\25.csv": `${PROFILE_HEADER}\r\n${profile("1")}\r\n` });
    await showProxies();
    fireEvent.change(search(), { target: { value: "wea" } });
    fireEvent.click(screen.getByRole("button", { name: "Profiles" }));
    await files().findByRole("button", { name: fileItem("25.csv") });
    expect(search().value).toBe("");
  });
});

describe("duplicate", () => {
  it("copies the saved bytes exactly to '<name> copy.txt'", async () => {
    const text = `${A}\r\n${B}\r\n`;
    backend({ "wealth.txt": text });
    await showProxies();
    rightClick("wealth.txt");
    fireEvent.click(menuItem("Duplicate"));
    await waitFor(() => expect(fileNames()).toEqual(["wealth copy", "wealth"]));
    expect(disk.get(P("wealth copy.txt"))).toBe(text);
    expect(writes.map((w) => w.cmd)).toEqual(["create_file"]);
  });

  it("picks the next free name", async () => {
    backend({ "wealth.txt": A, "wealth copy.txt": B });
    await showProxies();
    rightClick("wealth.txt");
    fireEvent.click(menuItem("Duplicate"));
    await waitFor(() => expect(disk.get(P("wealth copy 2.txt"))).toBe(A));
    expect(disk.get(P("wealth copy.txt"))).toBe(B);
  });
});

describe("rename", () => {
  async function startRename(name: string) {
    rightClick(name);
    fireEvent.click(menuItem("Rename…"));
    return (await screen.findByRole("textbox", { name: "New name" })) as HTMLInputElement;
  }

  it("renames in place after confirming, warning about tasks that use it", async () => {
    backend(
      { "wealth.txt": A },
      { "a.csv": taskFile([task(), task({ proxy: "us" })]), "b.csv": taskFile([task(), task()]) },
    );
    await showProxies();
    const input = await startRename("wealth.txt");
    expect(input.value).toBe("wealth");
    // No extension next to the box either.
    expect(input.closest(".file-rename")!.textContent).not.toContain(".txt");
    fireEvent.change(input, { target: { value: "wealth-2" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(fileNames()).toEqual(["wealth-2"]));
    expect(lastConfirm()).toContain("Rename proxy file wealth to wealth-2?");
    expect(lastConfirm()).toContain('3 tasks in 2 task files use "wealth" as the proxy group');
    expect(lastConfirm()).toContain("backed up first");
    expect(writes).toEqual([{ cmd: "rename_file", args: { from: P("wealth.txt"), to: P("wealth-2.txt") } }]);
  });

  it("no tasks using it, no task warning", async () => {
    backend({ "wealth.txt": A });
    await showProxies();
    const input = await startRename("wealth.txt");
    fireEvent.change(input, { target: { value: "w2" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(fileNames()).toEqual(["w2"]));
    expect(lastConfirm()).not.toContain("task");
  });

  it("keeps the renamed file open", async () => {
    backend({ "wealth.txt": A });
    await showProxies();
    fireEvent.click(fileButton("wealth.txt"));
    await screen.findByRole("heading", { name: "wealth" });
    const input = await startRename("wealth.txt");
    fireEvent.change(input, { target: { value: "w2" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByRole("heading", { name: "w2" })).toBeTruthy();
    expect(((await screen.findByRole("textbox", { name: "Proxy list" })) as HTMLTextAreaElement).value).toBe(A);
  });

  it("shows why a name can't be used and doesn't rename", async () => {
    backend({ "wealth.txt": A, "us.txt": B });
    await showProxies();
    const input = await startRename("wealth.txt");
    fireEvent.change(input, { target: { value: "US" } });
    expect(screen.getByText('A group named "us" already exists.')).toBeTruthy();
    fireEvent.change(input, { target: { value: "a:b" } });
    expect(screen.getByText(/can't contain/)).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("textbox", { name: "New name" })).toBeTruthy();
    expect(confirmAction).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it("Escape cancels; an unchanged name does nothing", async () => {
    backend({ "wealth.txt": A });
    await showProxies();
    let input = await startRename("wealth.txt");
    fireEvent.change(input, { target: { value: "other" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "New name" })).toBeNull();
    input = await startRename("wealth.txt");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryByRole("textbox", { name: "New name" })).toBeNull();
    expect(confirmAction).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it("saying no to the confirmation leaves it", async () => {
    backend({ "wealth.txt": A });
    vi.mocked(confirmAction).mockResolvedValue(false);
    await showProxies();
    const input = await startRename("wealth.txt");
    fireEvent.change(input, { target: { value: "w2" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(confirmAction).toHaveBeenCalled());
    expect(writes).toEqual([]);
    expect(fileNames()).toEqual(["wealth"]);
  });

  it("a failed rename says why", async () => {
    backend({ "wealth.txt": A });
    await showProxies();
    const input = await startRename("wealth.txt");
    fireEvent.change(input, { target: { value: "w2" } });
    disk.set(P("w2.txt"), "made elsewhere");
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(showMessage).toHaveBeenCalledWith(expect.stringContaining("Rename failed"), "Rename"));
    expect(disk.get(P("wealth.txt"))).toBe(A);
  });
});

describe("delete", () => {
  it("asks with the proxy count and the tasks using it, then deletes (backed up by delete_file)", async () => {
    backend({ "wealth.txt": `${A}\r\n${B}\r\n`, "us.txt": B }, { "a.csv": taskFile([task()]) });
    await showProxies();
    rightClick("wealth.txt");
    fireEvent.click(menuItem("Delete…"));
    await waitFor(() => expect(fileNames()).toEqual(["us"]));
    expect(lastConfirm()).toContain("Delete proxy file wealth (2 proxies)?");
    expect(lastConfirm()).toContain('1 task in 1 task file uses "wealth" as the proxy group');
    expect(lastConfirm()).toContain("backup is kept for 7 days");
    expect(writes).toEqual([{ cmd: "delete_file", args: { path: P("wealth.txt") } }]);
  });

  it("closes the file if it was open", async () => {
    backend({ "wealth.txt": A, "us.txt": B });
    await showProxies();
    fireEvent.click(fileButton("wealth.txt"));
    await screen.findByRole("heading", { name: "wealth" });
    rightClick("wealth.txt");
    fireEvent.click(menuItem("Delete…"));
    expect(await screen.findByText("Select a proxy file.")).toBeTruthy();
  });

  it("saying no keeps it", async () => {
    backend({ "wealth.txt": A });
    vi.mocked(confirmAction).mockResolvedValue(false);
    await showProxies();
    rightClick("wealth.txt");
    fireEvent.click(menuItem("Delete…"));
    await waitFor(() => expect(confirmAction).toHaveBeenCalled());
    expect(writes).toEqual([]);
    expect(fileNames()).toEqual(["wealth"]);
  });
});

describe("other modules", () => {
  const names = () =>
    files()
      .queryAllByRole("button")
      .filter((b) => b.classList.contains("file-item"))
      .map((b) => b.querySelector("span")!.firstChild!.textContent);

  async function show(module: string, file: string) {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: module }));
    await files().findByRole("button", { name: fileItem(file) });
  }

  async function renameTo(file: string, name: string) {
    rightClick(file);
    fireEvent.click(menuItem("Rename…"));
    const input = await screen.findByRole("textbox", { name: "New name" });
    fireEvent.change(input, { target: { value: name } });
    fireEvent.keyDown(input, { key: "Enter" });
  }

  const PROFILES = `${PROFILE_HEADER}\r\n${profile("1")}\r\n${profile("2")}\r\n`;

  it("profiles: duplicate copies the group's bytes to '<name> copy.csv'", async () => {
    backend({}, {}, { "profile\\25.csv": PROFILES });
    await show("Profiles", "25.csv");
    rightClick("25.csv");
    fireEvent.click(menuItem("Duplicate"));
    await waitFor(() => expect(names()).toEqual(["25 copy", "25"]));
    expect(disk.get(`${ROOT}\\profile\\25 copy.csv`)).toBe(PROFILES);
  });

  it("profiles: rename warns about tasks using the profile group", async () => {
    backend({}, { "a.csv": taskFile([task(), task({ group: "5" })]) }, { "profile\\25.csv": PROFILES });
    await show("Profiles", "25.csv");
    await renameTo("25.csv", "26");
    await waitFor(() => expect(names()).toEqual(["26"]));
    expect(lastConfirm()).toContain("Rename profile group 25 to 26?");
    expect(lastConfirm()).toContain('1 task in 1 task file uses "25" as the profile group');
    expect(writes).toEqual([
      { cmd: "rename_file", args: { from: `${ROOT}\\profile\\25.csv`, to: `${ROOT}\\profile\\26.csv` } },
    ]);
  });

  it("profiles: delete says how many profiles", async () => {
    backend({}, {}, { "profile\\25.csv": PROFILES });
    await show("Profiles", "25.csv");
    rightClick("25.csv");
    fireEvent.click(menuItem("Delete…"));
    await waitFor(() => expect(names()).toEqual([]));
    expect(lastConfirm()).toContain("Delete profile group 25 (2 profiles)?");
  });

  it("tasks: delete says how many rows, with no task warning, and closes the open file", async () => {
    backend({}, { "a.csv": taskFile([task(), task()]), "b.csv": taskFile([task()]) });
    await show("Tasks", "a.csv");
    fireEvent.click(files().getByRole("button", { name: fileItem("a") }));
    await screen.findByRole("heading", { name: "a" });
    rightClick("a.csv");
    fireEvent.click(menuItem("Delete…"));
    await waitFor(() => expect(names()).toEqual(["b"]));
    expect(lastConfirm()).toContain("Delete task file a (2 rows)?");
    expect(lastConfirm()).not.toContain("uses");
    expect(screen.queryByRole("heading", { name: "a" })).toBeNull();
  });

  it("tasks: rename keeps the open file open under its new name", async () => {
    backend({}, { "a.csv": taskFile([task()]) });
    await show("Tasks", "a.csv");
    fireEvent.click(files().getByRole("button", { name: fileItem("a") }));
    await screen.findByRole("heading", { name: "a" });
    await renameTo("a.csv", "drop");
    expect(await screen.findByRole("heading", { name: "drop" })).toBeTruthy();
    expect(disk.has(`${ROOT}\\task\\drop.csv`)).toBe(true);
  });

  it("accounts: rename warns about tasks using the account group; delete counts accounts", async () => {
    backend(
      {},
      { "a.csv": taskFile([task(), task()]) },
      { "account\\example.txt": "a@example.com:pw\r\nb@example.com:pw\r\n" },
    );
    await show("Accounts", "example.txt");
    await renameTo("example.txt", "main");
    await waitFor(() => expect(names()).toEqual(["main"]));
    expect(lastConfirm()).toContain("Rename account file example to main?");
    expect(lastConfirm()).toContain('2 tasks in 1 task file use "example" as the account group');
    rightClick("main.txt");
    fireEvent.click(menuItem("Delete…"));
    await waitFor(() => expect(names()).toEqual([]));
    expect(lastConfirm()).toContain("Delete account file main (2 accounts)?");
  });

  it("accounts: duplicate copies the bytes exactly", async () => {
    const text = "a@example.com:pw\nodd line\r\n";
    backend({}, {}, { "account\\example.txt": text });
    await show("Accounts", "example.txt");
    rightClick("example.txt");
    fireEvent.click(menuItem("Duplicate"));
    await waitFor(() => expect(disk.get(`${ROOT}\\account\\example copy.txt`)).toBe(text));
  });
});

describe("New button", () => {
  async function show(module: string) {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: module }));
    await files().findByRole("button", { name: "New" });
  }

  async function create(name: string) {
    fireEvent.click(files().getByRole("button", { name: "New" }));
    const input = await files().findByRole("textbox", { name: "Name of the new file" });
    fireEvent.change(input, { target: { value: name } });
    fireEvent.keyDown(input, { key: "Enter" });
  }

  it("sits next to Refresh in every module", async () => {
    backend({});
    render(<App />);
    for (const m of ["Accounts", "Profiles", "Proxies", "Tasks"]) {
      fireEvent.click(await screen.findByRole("button", { name: m }));
      const head = files().getByRole("button", { name: "Refresh" }).parentElement!;
      expect(within(head).getAllByRole("button").map((b) => b.textContent)).toEqual(["New", "Refresh"]);
    }
  });

  it("proxies: creates an empty .txt with create_file and opens it", async () => {
    backend({ "wealth.txt": A });
    await show("Proxies");
    await create("isp");
    await waitFor(() => expect(fileNames()).toEqual(["isp", "wealth"]));
    expect(writes).toEqual([{ cmd: "create_file", args: { path: P("isp.txt"), text: "" } }]);
    expect(await screen.findByRole("heading", { name: "isp" })).toBeTruthy();
    expect(files().getByRole("button", { name: fileItem("isp") }).getAttribute("aria-current")).toBe("true");
  });

  it("profiles: a new group has just the header, CRLF", async () => {
    backend({});
    await show("Profiles");
    await create("30");
    await waitFor(() => expect(fileNames()).toEqual(["30"]));
    expect(writes).toEqual([
      { cmd: "create_file", args: { path: `${ROOT}\\profile\\30.csv`, text: `${PROFILE_HEADER}\r\n` } },
    ]);
    expect(await screen.findByRole("heading", { name: "30" })).toBeTruthy();
  });

  it("tasks: a new task file has just the header", async () => {
    backend({});
    await show("Tasks");
    await create("drop");
    await waitFor(() => expect(fileNames()).toEqual(["drop"]));
    expect(disk.get(`${ROOT}\\task\\drop.csv`)).toBe(taskFile([]));
    expect(await screen.findByRole("heading", { name: "drop" })).toBeTruthy();
  });

  it("accounts: creates an empty .txt", async () => {
    backend({});
    await show("Accounts");
    await create("main");
    await waitFor(() => expect(fileNames()).toEqual(["main"]));
    expect(writes).toEqual([{ cmd: "create_file", args: { path: `${ROOT}\\account\\main.txt`, text: "" } }]);
  });

  it("shows why a name can't be used and creates nothing", async () => {
    backend({ "wealth.txt": A });
    await show("Proxies");
    await create("Wealth");
    expect(files().getByText('A group named "wealth" already exists.')).toBeTruthy();
    await create("a,b");
    expect(files().getByText(/can't contain/)).toBeTruthy();
    expect(writes).toEqual([]);
  });

  it("Escape cancels, and an empty name does nothing", async () => {
    backend({ "wealth.txt": A });
    await show("Proxies");
    await create("");
    expect(files().getByRole("textbox", { name: "Name of the new file" })).toBeTruthy();
    fireEvent.keyDown(files().getByRole("textbox", { name: "Name of the new file" }), { key: "Escape" });
    expect(files().queryByRole("textbox", { name: "Name of the new file" })).toBeNull();
    expect(writes).toEqual([]);
  });

  it("never overwrites: a failed create says why", async () => {
    backend({ "wealth.txt": A });
    await show("Proxies");
    // Made by another program after the list was read.
    disk.set(P("isp.txt"), B);
    await create("isp");
    await waitFor(() => expect(showMessage).toHaveBeenCalled());
    expect(vi.mocked(showMessage).mock.calls[0][0]).toContain("Create failed: The file exists.");
    expect(disk.get(P("isp.txt"))).toBe(B);
  });
});
