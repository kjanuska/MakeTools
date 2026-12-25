import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { confirmAction } from "../../lib/dialogs";
import type { FileEntry } from "../../lib/fs";
import { getReleases, setReleases } from "../../lib/settings";
import { ReleaseList } from "./ReleaseList";
import { ReleaseView } from "./ReleaseView";
import { TaskStore } from "../tasks/store";
import { useReleases } from "./useReleases";
import type { Release } from "./releases";

vi.mock("../../lib/settings", () => ({ getReleases: vi.fn(), setReleases: vi.fn(async () => {}) }));
vi.mock("../../lib/dialogs", () => ({ confirmAction: vi.fn() }));

const entry = (name: string): FileEntry => ({ name, path: `/t/${name}`, size: 1, modifiedMs: 1 });
const rel = (id: string, name: string, files: string[] = []): Release => ({ id, name, files });

const store = new TaskStore();
function Harness({ taskFiles }: { taskFiles: FileEntry[] | null }) {
  const api = useReleases("/mb");
  const [sel, setSel] = useState<string | null>(null);
  const release = api.releases?.find((r) => r.id === sel);
  return (
    <>
      <ReleaseList api={api} selectedId={sel} onSelect={setSel} />
      {release && <ReleaseView key={release.id} api={api} store={store} onOpenFile={() => {}} release={release} taskFiles={taskFiles} onDeleted={() => setSel(null)} />}
    </>
  );
}

const saved = () => vi.mocked(setReleases).mock.calls[vi.mocked(setReleases).mock.calls.length - 1][1];
const open = async (name: string) => fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${name}`) }));
const main = () => document.querySelector(".release-view") as HTMLElement;

beforeEach(() => {
  vi.mocked(confirmAction).mockReset().mockResolvedValue(true);
  vi.mocked(getReleases).mockResolvedValue([]);
});

describe("release list", () => {
  it("creates a release and rejects empty and duplicate names inline", async () => {
    vi.mocked(getReleases).mockResolvedValue([rel("a", "9am")]);
    render(<Harness taskFiles={[]} />);
    const input = await screen.findByRole("textbox", { name: "New release name" });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(screen.getByText("Enter a name.")).toBeTruthy();
    fireEvent.change(input, { target: { value: "9AM" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(screen.getByText('A release named "9AM" already exists.')).toBeTruthy();
    fireEvent.change(input, { target: { value: " 10am " } });
    expect(screen.queryByText(/already exists/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(saved().map((r: Release) => r.name)).toEqual(["9am", "10am"]));
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("renames, with errors for empty and duplicate names", async () => {
    vi.mocked(getReleases).mockResolvedValue([rel("a", "9am"), rel("b", "noon")]);
    render(<Harness taskFiles={[]} />);
    await open("9am");
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    const input = screen.getByRole("textbox", { name: "Release name" });
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Enter a name.")).toBeTruthy();
    fireEvent.change(input, { target: { value: "NOON" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText('A release named "NOON" already exists.')).toBeTruthy();
    fireEvent.change(input, { target: { value: "8am" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByRole("heading", { name: "8am" })).toBeTruthy();
    expect(saved().map((r: Release) => r.name)).toEqual(["8am", "noon"]);
  });

  it("deletes after a confirmation that says the files stay; No keeps it", async () => {
    vi.mocked(getReleases).mockResolvedValue([rel("a", "9am", ["a.csv"])]);
    vi.mocked(confirmAction).mockResolvedValueOnce(false);
    render(<Harness taskFiles={[entry("a.csv")]} />);
    await open("9am");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(confirmAction).toHaveBeenCalledTimes(1));
    expect(vi.mocked(confirmAction).mock.calls[0][0]).toContain("task files are not deleted");
    expect(setReleases).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(saved()).toEqual([]));
    expect(screen.queryByRole("heading", { name: "9am" })).toBeNull();
    expect(await screen.findByText("No releases yet.")).toBeTruthy();
  });
});

describe("release page", () => {
  it("removes a file from the release only", async () => {
    vi.mocked(getReleases).mockResolvedValue([rel("a", "9am", ["a.csv", "b.csv"])]);
    render(<Harness taskFiles={[entry("a.csv"), entry("b.csv")]} />);
    await open("9am");
    fireEvent.click(screen.getByRole("button", { name: "Remove a" }));
    await waitFor(() => expect(saved()).toEqual([rel("a", "9am", ["b.csv"])]));
    expect(screen.queryByRole("button", { name: "Remove a" })).toBeNull();
  });

  it("marks files missing from the task folder, only once the listing is loaded; they stay removable", async () => {
    vi.mocked(getReleases).mockResolvedValue([rel("a", "9am", ["a.csv", "gone.csv"])]);
    const { rerender } = render(<Harness taskFiles={null} />);
    await open("9am");
    expect(screen.queryByText("missing")).toBeNull();
    rerender(<Harness taskFiles={[entry("a.csv")]} />);
    const rows = within(screen.getByRole("list", { name: "Task files" })).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual(["a RemoveLoading…", "gone missing Remove"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove gone" }));
    await waitFor(() => expect(saved()).toEqual([rel("a", "9am", ["a.csv"])]));
  });

  describe("Add task files", () => {
    const files = ["alpha.csv", "beta.csv", "gamma.csv", "taken.csv"].map(entry);
    async function openPicker() {
      vi.mocked(getReleases).mockResolvedValue([rel("a", "9am", ["gamma.csv"]), rel("b", "noon", ["taken.csv"])]);
      render(<Harness taskFiles={files} />);
      await open("9am");
      fireEvent.click(screen.getByRole("button", { name: "Add task files" }));
      return within(screen.getByRole("region", { name: "Add task files" }));
    }

    it("filters by search, leaves out files already added, disables a file of another release and names it", async () => {
      const picker = await openPicker();
      expect(picker.getAllByRole("checkbox")).toHaveLength(3);
      expect(picker.queryByText("gamma")).toBeNull();
      const taken = picker.getByRole("checkbox", { name: /taken/ }) as HTMLInputElement;
      expect(taken.disabled).toBe(true);
      expect(picker.getByText("(in noon)")).toBeTruthy();
      fireEvent.change(picker.getByRole("searchbox", { name: "Search task files" }), { target: { value: "ALP" } });
      expect(picker.getAllByRole("checkbox")).toHaveLength(1);
      fireEvent.change(picker.getByRole("searchbox", { name: "Search task files" }), { target: { value: "zzz" } });
      expect(picker.getByText("No task files match.")).toBeTruthy();
    });

    it("adds several checked files together", async () => {
      const picker = await openPicker();
      fireEvent.click(picker.getByRole("checkbox", { name: /alpha/ }));
      fireEvent.click(picker.getByRole("checkbox", { name: /beta/ }));
      fireEvent.click(picker.getByRole("button", { name: "Add 2 files" }));
      await waitFor(() => expect(saved()[0].files).toEqual(["gamma.csv", "alpha.csv", "beta.csv"]));
      expect(screen.queryByRole("region", { name: "Add task files" })).toBeNull();
    });
  });
});

describe("load error and loading", () => {
  it("shows the error and disables edits", async () => {
    vi.mocked(getReleases).mockRejectedValue("disk on fire");
    render(<Harness taskFiles={[]} />);
    expect(await screen.findByText(/Couldn't load the releases: disk on fire/)).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "New release name" }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Create" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows a loading state", () => {
    vi.mocked(getReleases).mockReturnValue(new Promise(() => {}));
    render(<Harness taskFiles={[]} />);
    expect(screen.getByText("Loading releases…")).toBeTruthy();
    expect(main()).toBeNull();
  });
});
