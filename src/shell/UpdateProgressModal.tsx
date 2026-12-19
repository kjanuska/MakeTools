// Covers the app while an update downloads and then installs/restarts. It has
// no buttons: Escape does nothing and keys don't reach the app behind it.
import { useEffect } from "react";
import type { UpdateStatus } from "./useUpdater";

export function UpdateProgressModal({ status }: { status: UpdateStatus }) {
  const active = status.kind === "downloading" || status.kind === "restarting";

  useEffect(() => {
    if (!active) return;
    const previous = document.activeElement as HTMLElement | null;
    previous?.blur();
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (previous?.isConnected) previous.focus();
    };
  }, [active]);

  if (status.kind !== "downloading" && status.kind !== "restarting") return null;
  const downloading = status.kind === "downloading";
  const percent = downloading && status.progress !== null ? Math.round(status.progress * 100) : null;
  return (
    <div className="dialog-backdrop">
      <div
        className="dialog update-progress"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="update-progress-title"
      >
        <div className="dialog-head">
          <h2 id="update-progress-title">
            {downloading ? `Downloading ${status.version}` : `Installing ${status.version}`}
          </h2>
        </div>
        {downloading ? (
          <>
            <div
              className={percent === null ? "progress-bar indeterminate" : "progress-bar"}
              role="progressbar"
              aria-label={`Downloading ${status.version}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent ?? undefined}
            >
              <div className="progress-fill" style={percent === null ? undefined : { width: `${percent}%` }} />
            </div>
            {percent !== null && <p className="dialog-text">{percent}%</p>}
          </>
        ) : (
          <p className="dialog-text" role="status">
            <span className="spinner" aria-hidden="true" /> Make Tools is restarting to finish the update…
          </p>
        )}
      </div>
    </div>
  );
}
