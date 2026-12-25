// Releases follow task file renames and deletes made through the file menu and the task overview.
import { mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import { confirmAction, showMessage } from "../../lib/dialogs";
import type { FileEntry } from "../../lib/fs";
import { PROFILE_HEADER } from "../../lib/formats/profiles";
import { getMakebotPath, getReleases, getSites, setReleases } from "../../lib/settings";
import { guardWindowClose } from "../../lib/window";
import { fileItem } from "../../test/fileList";
import { profile, task, taskFile } from "../tasks/testing";

vi.mock("../../lib/settings", () => ({
  getMakebotPath: vi.fn(),
  setMakebotPath: vi.fn(),
  getShortcutOverrides: vi.fn(async () => ({})),
  setShortcutOverrides: vi.fn(async () => {}),
  getSites: vi.fn(),
  getSiteNotes: vi.fn(async () => ({})),
  getReleases: vi.fn(),
  setReleases: vi.fn(async () => {}),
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

const ROOT = "C:\\Makebot";
const PROFILES = `${PROFILE_HEADER}\r\n${profile("1")}\r\n`;
let disk: Map<string, string>;

function backend(files: Record<string, string>) {
  disk = new Map(Object.entries(files).map(([n, t]): [string, string] => [`${ROOT}\\${n}`, t]));
  mockIPC((cmd, a) => {
    const args = a as Record<string, string>;
    switch (cmd) {
      case "list_files":
        return [...disk.keys()]
          .filter((p) => p.startsWith(args.dir + "\\") && p.endsWith("." + args.extension))
          .sort()
          .map((path): FileEntry => ({ name: path.slice(args.dir.length + 1), path, size: disk.get(path)!.length, modifiedMs: 1 }));
      case "read_text":
        return { text: disk.get(args.path)!, lineEnding: "crlf", hasBom: false };
      case "rename_file":
        disk.set(args.to, disk.get(args.from)!);
        disk.delete(args.from);
        return null;
      case "delete_file":
        disk.delete(args.path);
        return null;
      case "list_backups":
        return [];
      default:
        throw `unexpected command ${cmd}`;
    }
  });
}

const RELEASES = [{ id: "r1", name: "9am", files: ["a.csv", "b.csv"] }];
const lastSaved = () => vi.mocked(setReleases).mock.calls[vi.mocked(setReleases).mock.calls.length - 1][1];
const files = () => within(screen.getByRole("region", { name: "Files" }));

beforeEach(() => {
  vi.mocked(getMakebotPath).mockResolvedValue(ROOT);
  vi.mocked(guardWindowClose).mockResolvedValue(() => {});
  vi.mocked(confirmAction).mockReset().mockResolvedValue(true);
  vi.mocked(showMessage).mockReset();
  vi.mocked(getSites).mockResolvedValue([]);
  vi.mocked(getReleases).mockResolvedValue(RELEASES);
  backend({
    "task\\a.csv": taskFile([
      task({ site: "kith.com", size: "10" }),
      task({ site: "dtlr.com", size: "4", input: "tee" }),
      task({ site: "kith.com", size: "13" }),
      task({ site: "kith.com", size: "random" }),
    ]),
    "task\\b.csv": taskFile([task()]),
    "profile\\a.csv": PROFILES,
  });
});

async function show(module: string, file: string) {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: module }));
  await files().findByRole("button", { name: fileItem(file) });
}

describe("task files in releases", () => {
  it("renaming through the file menu updates the release", async () => {
    await show("Tasks", "a.csv");
    fireEvent.contextMenu(files().getByRole("button", { name: fileItem("a.csv") }), { clientX: 1, clientY: 1 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    const input = await screen.findByRole("textbox", { name: "New name" });
    fireEvent.change(input, { target: { value: "z" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(lastSaved()).toEqual([{ id: "r1", name: "9am", files: ["z.csv", "b.csv"] }]));
  });

  it("deleting through the file menu updates the release", async () => {
    await show("Tasks", "a.csv");
    fireEvent.contextMenu(files().getByRole("button", { name: fileItem("a.csv") }), { clientX: 1, clientY: 1 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));
    await waitFor(() => expect(lastSaved()).toEqual([{ id: "r1", name: "9am", files: ["b.csv"] }]));
  });

  it("renaming and deleting through the task overview update the release", async () => {
    await show("Tasks", "a.csv");
    fireEvent.click(await screen.findByRole("button", { name: "Rename a" }));
    const input = screen.getByDisplayValue("a");
    fireEvent.change(input, { target: { value: "z" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(lastSaved()).toEqual([{ id: "r1", name: "9am", files: ["z.csv", "b.csv"] }]));
    fireEvent.click(await screen.findByRole("button", { name: "Delete b" }));
    await waitFor(() => expect(lastSaved()).toEqual([{ id: "r1", name: "9am", files: ["z.csv"] }]));
  });

  it("a profile group with the same name is not a task file: renaming/deleting it leaves releases alone", async () => {
    await show("Profiles", "a.csv");
    fireEvent.contextMenu(files().getByRole("button", { name: fileItem("a.csv") }), { clientX: 1, clientY: 1 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    const input = await screen.findByRole("textbox", { name: "New name" });
    fireEvent.change(input, { target: { value: "p" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(disk.has(`${ROOT}\\profile\\p.csv`)).toBe(true));
    fireEvent.contextMenu(await files().findByRole("button", { name: fileItem("p.csv") }), { clientX: 1, clientY: 1 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete…" }));
    await waitFor(() => expect(disk.has(`${ROOT}\\profile\\p.csv`)).toBe(false));
    expect(setReleases).not.toHaveBeenCalled();
  });
});

describe("Releases sidebar entry", () => {
  it("opens the list and a release, and going back to Tasks works", async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Releases" }));
    fireEvent.click(await screen.findByRole("button", { name: /^9am/ }));
    expect(await screen.findByRole("heading", { name: "9am" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Task files" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
    expect(await screen.findByRole("region", { name: "Files" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "9am" })).toBeNull();
  });
});

describe("release view: summaries and opening files", () => {
  const openRelease = async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Releases" }));
    fireEvent.click(await screen.findByRole("button", { name: /^9am/ }));
    await screen.findByRole("heading", { name: "9am" });
  };
  const summary = (name: string) => screen.findByLabelText(`Summary of ${name}`);

  it("shows sites, inputs and the size range (numbers compared as numbers, text kept)", async () => {
    await openRelease();
    const a = await summary("a");
    await waitFor(() => expect(a.textContent).toContain("Sites: kith.com, dtlr.com"));
    expect(a.textContent).toContain("Inputs: box logo -tee, tee");
    expect(a.textContent).toContain("Sizes: 4 – 13, random");
    expect((await summary("b")).textContent).toContain("Sizes: random");
  });

  it("shows loading, unreadable and wrong-header files as a status, and keeps the missing marker", async () => {
    vi.mocked(getReleases).mockResolvedValue([
      { id: "r1", name: "9am", files: ["a.csv", "bad.csv", "gone.csv"] },
    ]);
    disk.set(`${ROOT}\\task\\bad.csv`, "not,the,header\n1,2,3\n");
    await openRelease();
    expect((await summary("bad")).textContent).toContain("header doesn't match");
    const gone = screen.getByText("gone").closest("li")!;
    expect(gone.textContent).toContain("missing");
    expect(within(gone).queryByLabelText("Summary of gone")).toBeNull();
    expect(within(gone).getByRole("button", { name: "Remove gone" })).toBeTruthy();
  });

  it("opens a file in the task file view; Back returns to the release", async () => {
    await openRelease();
    fireEvent.click(await screen.findByRole("button", { name: "Open a" }));
    expect(await screen.findByRole("button", { name: "← Back to 9am" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "← All task files" })).toBeNull();
    // Releases stays highlighted in the sidebar.
    expect(screen.getByRole("button", { name: "Releases" }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByRole("tab", { name: "Raw rows" }));
    expect(await screen.findByRole("button", { name: "← Back to 9am" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "← Back to 9am" }));
    expect(await screen.findByRole("list", { name: "Task files" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "9am" })).toBeTruthy();
  });

  it("clicking Tasks while a release file is open leaves it, and the normal back label is unchanged", async () => {
    await openRelease();
    fireEvent.click(await screen.findByRole("button", { name: "Open a" }));
    await screen.findByRole("button", { name: "← Back to 9am" });
    fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
    fireEvent.click(await files().findByRole("button", { name: fileItem("a.csv") }));
    expect(await screen.findByRole("button", { name: "← All task files" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Back to 9am/ })).toBeNull();
  });
});
