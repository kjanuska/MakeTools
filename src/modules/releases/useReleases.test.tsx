import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getReleases, setReleases } from "../../lib/settings";
import { useReleases } from "./useReleases";

const db: Record<string, unknown> = {};
vi.mock("../../lib/settings", () => ({
  getReleases: vi.fn(async (p: string) => (db[p] as never) ?? []),
  setReleases: vi.fn(async (p: string, l: unknown) => {
    db[p] = JSON.parse(JSON.stringify(l));
  }),
}));

beforeEach(() => {
  for (const k of Object.keys(db)) delete db[k];
});

async function loaded(path: string) {
  const h = renderHook(({ p }) => useReleases(p), { initialProps: { p: path } });
  await waitFor(() => expect(h.result.current.releases).not.toBeNull());
  return h;
}

describe("useReleases", () => {
  it("persists per folder path and round-trips after a restart", async () => {
    const a = await loaded("C:\\A");
    act(() => void a.result.current.create("9am"));
    const id = a.result.current.releases![0].id;
    act(() => void a.result.current.addFiles(id, ["1.csv"]));
    await waitFor(() => expect(db["C:\\A"]).toBeTruthy());
    a.unmount();

    const again = await loaded("C:\\A");
    expect(again.result.current.releases![0].files).toEqual(["1.csv"]);
    again.rerender({ p: "C:\\B" });
    await waitFor(() => expect(again.result.current.releases).toEqual([]));
    act(() => again.result.current.fileDeleted("1.csv"));
    expect(db["C:\\A"]).toEqual([expect.objectContaining({ files: ["1.csv"] })]);
  });

  it("follows file renames and deletes", async () => {
    const h = await loaded("C:\\A");
    act(() => void h.result.current.create("r"));
    const id = h.result.current.releases![0].id;
    act(() => void h.result.current.addFiles(id, ["1.csv", "2.csv"]));
    act(() => h.result.current.fileRenamed("1.csv", "9.csv"));
    act(() => h.result.current.fileDeleted("2.csv"));
    expect(h.result.current.releases![0].files).toEqual(["9.csv"]);
  });

  it("rejects a file already in another release", async () => {
    const h = await loaded("C:\\A");
    act(() => void h.result.current.create("a"));
    act(() => void h.result.current.create("b"));
    const [a, b] = h.result.current.releases!;
    act(() => void h.result.current.addFiles(a.id, ["1.csv"]));
    let err: string | null = null;
    act(() => {
      err = h.result.current.addFiles(b.id, ["1.csv"]);
    });
    expect(err).toContain("Already in another release");
  });

  it("a load error blocks edits and writes nothing", async () => {
    vi.mocked(getReleases).mockRejectedValueOnce(new Error("bad"));
    const h = renderHook(() => useReleases("C:\\A"));
    await waitFor(() => expect(h.result.current.loadError).toContain("bad"));
    let err: string | null = null;
    act(() => {
      err = h.result.current.create("x");
      h.result.current.fileDeleted("1.csv");
    });
    expect(err).toContain("can't be changed");
    expect(h.result.current.releases).toBeNull();
    expect(setReleases).not.toHaveBeenCalled();
  });
});
