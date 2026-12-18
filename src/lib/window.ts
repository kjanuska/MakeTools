import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

/** Shows the main window and closes the splash. Safe to call more than once. */
export function appReady(): Promise<void> {
  return invoke("app_ready");
}

/**
 * Runs `shouldClose` when the user closes the window; returning false keeps
 * it open. Resolves to an unsubscribe function.
 */
export function guardWindowClose(shouldClose: () => Promise<boolean>): Promise<() => void> {
  return getCurrentWindow().onCloseRequested(async (event) => {
    if (!(await shouldClose())) event.preventDefault();
  });
}
