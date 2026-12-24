import { fireEvent, within } from "@testing-library/react";

/** Opens a Dropdown and picks the option with this value or label, like choosing in a native select. */
export function pickOption(trigger: HTMLElement, valueOrLabel: string) {
  if (trigger.getAttribute("aria-expanded") !== "true") fireEvent.click(trigger);
  const list = document.getElementById(trigger.getAttribute("aria-controls") ?? "");
  if (!list) throw new Error("The dropdown did not open");
  const option =
    [...list.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.dataset.value === valueOrLabel) ??
    within(list).getByRole("option", { name: valueOrLabel });
  fireEvent.mouseDown(option);
  if (option.isConnected) fireEvent.click(option);
}

/** The labels of a Dropdown's options, in order (opens the menu and closes it again). */
export function optionLabels(trigger: HTMLElement): string[] {
  fireEvent.click(trigger);
  const list = document.getElementById(trigger.getAttribute("aria-controls") ?? "");
  if (!list) throw new Error("The dropdown did not open");
  const labels = [...list.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? "");
  fireEvent.keyDown(trigger, { key: "Escape" });
  return labels;
}
