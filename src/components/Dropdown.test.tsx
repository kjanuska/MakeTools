import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { optionLabels, pickOption } from "../test/pickOption";
import { Dropdown } from "./Dropdown";

const OPTIONS = [
  { value: "a", label: "Apple" },
  { value: "b", label: "Banana" },
  { value: "c", label: "Cherry", disabled: true },
  { value: "d", label: "Date" },
];

function setup(props: Partial<React.ComponentProps<typeof Dropdown>> = {}) {
  const onChange = vi.fn();
  render(<Dropdown aria-label="Fruit" value="a" options={OPTIONS} onChange={onChange} {...props} />);
  return { onChange, trigger: screen.getByRole("combobox", { name: "Fruit" }) };
}

describe("Dropdown", () => {
  it("shows the selected label and renders no menu while closed", () => {
    const { trigger } = setup();
    expect(trigger.textContent).toContain("Apple");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("opens on click, marks the selected option, and closes on a second click", () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    expect(screen.getByRole("option", { name: "Apple" }).getAttribute("aria-selected")).toBe("true");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(trigger);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("picks an option with the mouse and returns focus to the trigger", () => {
    const { trigger, onChange } = setup();
    pickOption(trigger, "Banana");
    expect(onChange).toHaveBeenCalledWith("b");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("doesn't fire a change for the value it already has", () => {
    const { trigger, onChange } = setup();
    pickOption(trigger, "Apple");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("opens with Enter, Space and Alt+Down, moves with arrows (skipping disabled) and picks with Enter", () => {
    const { trigger, onChange } = setup();
    fireEvent.keyDown(trigger, { key: "ArrowDown", altKey: true });
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(trigger.getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { name: "Banana" }).id);
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(trigger.getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { name: "Date" }).id);
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("d");
    fireEvent.keyDown(trigger, { key: " " });
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(trigger, { key: "Escape" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(screen.getByRole("listbox")).toBeTruthy();
  });

  it("closes on Escape without changing the value", () => {
    const { trigger, onChange } = setup();
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("closes on a click outside", () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("jumps to an option by typing its first letters", () => {
    const { trigger, onChange } = setup();
    fireEvent.keyDown(trigger, { key: "b" });
    expect(onChange).toHaveBeenCalledWith("b");
  });

  it("moves the highlight by typing while open", () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: "d" });
    expect(trigger.getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { name: "Date" }).id);
  });

  it("hands Up/Down and Enter to onKeyDown while closed, but not while open", () => {
    const onKeyDown = vi.fn();
    const { trigger } = setup({ onKeyDown });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(trigger, { key: "ArrowDown", altKey: true });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  it("stays closed when onKeyDown handles Enter", () => {
    const { trigger } = setup({ onKeyDown: (e) => e.preventDefault() });
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("can't be opened when disabled", () => {
    const { trigger } = setup({ disabled: true });
    fireEvent.click(trigger);
    expect((trigger as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("ignores clicks on a disabled option", () => {
    const { trigger, onChange } = setup();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: "Cherry" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows the placeholder when no option has the value, and lists every option", () => {
    const { trigger } = setup({ value: "zzz", placeholder: "Pick…" });
    expect(trigger.textContent).toContain("Pick…");
    expect(optionLabels(trigger)).toEqual(["Apple", "Banana", "Cherry", "Date"]);
  });

  it("filters the options with a search box", () => {
    const { trigger, onChange } = setup({ searchable: true });
    fireEvent.click(trigger);
    fireEvent.change(screen.getByLabelText("Search options"), { target: { value: "an" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Banana"]);
    fireEvent.keyDown(screen.getByLabelText("Search options"), { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("b");
  });

  it("matches the search against searchText when an option has it", () => {
    const { trigger } = setup({
      searchable: true,
      options: [
        { value: "a", label: "A (2 items)", searchText: "A" },
        { value: "b", label: "B (1 item)", searchText: "B" },
      ],
    });
    fireEvent.click(trigger);
    fireEvent.change(screen.getByLabelText("Search options"), { target: { value: "item" } });
    expect(screen.queryAllByRole("option")).toEqual([]);
    fireEvent.change(screen.getByLabelText("Search options"), { target: { value: "b" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["B (1 item)"]);
  });
});
