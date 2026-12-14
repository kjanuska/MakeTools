// The task builder's size editor: a dropdown to tick shoe sizes in, with
// "Custom" at the bottom for anything else as free text (random, S&M, …).
import { useEffect, useRef, useState } from "react";
import { joinSizes, sizeOptions, splitSizes, toggleSize } from "./sizes";

interface Props {
  /** The value as in the file, e.g. "9&9.5&10". */
  value: string;
  label: string;
  onChange: (value: string) => void;
}

export function SizePicker({ value, label, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [customPicked, setCustomPicked] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const sizes = splitSizes(value);
  // A value that isn't a list of sizes can only be shown as text.
  const custom = customPicked || sizes === null;

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const toggle = (size: string) => {
    setCustomPicked(false);
    onChange(joinSizes(toggleSize(sizes ?? [], size)));
  };
  const toggleCustom = () => {
    if (custom) {
      setCustomPicked(false);
      if (sizes === null) onChange("");
    } else {
      setCustomPicked(true);
      setOpen(false);
    }
  };

  return (
    <div
      className="parts-cell size-picker"
      ref={boxRef}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation();
        setOpen(false);
        toggleRef.current?.focus();
      }}
    >
      {custom && (
        <input
          className="cell"
          aria-label={label}
          value={value}
          placeholder="e.g. random, S&M"
          spellCheck={false}
          autoComplete="off"
          // Only when Custom was just picked, not when a file with a custom size opens.
          autoFocus={customPicked}
          onChange={(e) => {
            // Stay a text box while typing, also when the text becomes a list of sizes.
            setCustomPicked(true);
            onChange(e.target.value);
          }}
        />
      )}
      <button
        type="button"
        ref={toggleRef}
        className={custom ? "size-toggle" : "cell size-toggle"}
        aria-label={custom ? `Pick sizes: ${label}` : label}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={custom ? "Pick sizes" : sizes.join(", ") || undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {!custom && (
          <span className={sizes.length ? "size-list" : "size-list muted"}>{sizes.join(", ") || "Pick sizes…"}</span>
        )}
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="parts-editor size-menu" role="dialog" aria-label={`Edit ${label}`}>
          <div className="size-options">
            {sizeOptions(sizes ?? []).map((s) => (
              <label key={s}>
                <input type="checkbox" checked={sizes?.includes(s) ?? false} onChange={() => toggle(s)} /> {s}
              </label>
            ))}
          </div>
          <label className="size-custom">
            <input type="checkbox" checked={custom} onChange={toggleCustom} /> Custom
          </label>
        </div>
      )}
    </div>
  );
}
