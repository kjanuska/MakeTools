// The task builder's size editor: a dropdown to tick shoe sizes in, with
// "Custom" at the bottom for anything else as free text (S&M, whole, …).
// Nothing ticked or typed means "random".
import { useEffect, useRef, useState } from "react";
import { DEFAULT_SIZE, joinSizes, sizeOptions, splitSizes, toggleSizeRange } from "./sizes";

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
  /** The custom box was emptied: it stays empty while the value is "random". */
  const [blank, setBlank] = useState(false);
  /** The last size clicked, where a shift-click's range starts; reset when the menu closes. */
  const anchorRef = useRef<string | null>(null);
  const shiftRef = useRef(false);
  const sizes = value === DEFAULT_SIZE ? [] : splitSizes(value);
  // A value that isn't a list of sizes can only be shown as text.
  const custom = customPicked || sizes === null;

  useEffect(() => {
    if (!open) {
      anchorRef.current = null;
      return;
    }
    const close = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const toggle = (size: string) => {
    setCustomPicked(false);
    const anchor = shiftRef.current ? anchorRef.current : null;
    shiftRef.current = false;
    anchorRef.current = size;
    const next = toggleSizeRange(sizes ?? [], sizeOptions(sizes ?? []), anchor, size);
    onChange(joinSizes(next) || DEFAULT_SIZE);
  };
  const toggleCustom = () => {
    if (custom) {
      setCustomPicked(false);
      if (sizes === null) onChange(DEFAULT_SIZE);
    } else {
      setCustomPicked(true);
      setBlank(value === DEFAULT_SIZE);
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
          value={blank && value === DEFAULT_SIZE ? "" : value}
          placeholder={DEFAULT_SIZE}
          spellCheck={false}
          autoComplete="off"
          // Only when Custom was just picked, not when a file with a custom size opens.
          autoFocus={customPicked}
          onChange={(e) => {
            // Stay a text box while typing, also when the text becomes a list of sizes.
            setCustomPicked(true);
            const empty = e.target.value.trim() === "";
            setBlank(empty);
            onChange(empty ? DEFAULT_SIZE : e.target.value);
          }}
        />
      )}
      <button
        type="button"
        ref={toggleRef}
        className={custom ? "dropdown-trigger size-toggle" : "dropdown-trigger cell size-toggle"}
        aria-label={custom ? `Pick sizes: ${label}` : label}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={custom ? "Pick sizes" : sizes.join(", ") || value || undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {!custom && (
          // Empty only when the file's size is: that's flagged until something is picked.
          <span className={sizes.length ? "size-list" : "size-list muted"}>
            {sizes.join(", ") || value || "Pick sizes…"}
          </span>
        )}
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="parts-editor size-menu" role="dialog" aria-label={`Edit ${label}`}>
          <div className="size-options">
            {sizeOptions(sizes ?? []).map((s) => (
              <label
                key={s}
                // Shift-click would otherwise select the text between the two clicks.
                onMouseDown={(e) => {
                  if (e.shiftKey) e.preventDefault();
                }}
              >
                <input
                  type="checkbox"
                  checked={sizes?.includes(s) ?? false}
                  // The click (from the box or its label) comes before onChange.
                  onClick={(e) => {
                    shiftRef.current = e.shiftKey;
                  }}
                  onChange={() => toggle(s)}
                />{" "}
                {s}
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
