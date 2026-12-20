// A single-select dropdown that follows the app's theme, replacing the native
// <select>. The trigger is a button (so grid cells can focus it and track keys);
// the menu is drawn only while open, in a portal with fixed positioning so the
// grid's scroll container can't clip it. Focus stays on the trigger and the
// highlighted option is exposed with aria-activedescendant.
//
// Keys: Alt+Down / Space / Enter open it (Enter first goes to `onKeyDown`, so a
// grid can use it to change rows); letters jump to the next matching option;
// Up/Down move the highlight while open (when closed they go to `onKeyDown`);
// Enter picks; Escape closes without changing the value.
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";

export interface DropdownOption {
  value: string;
  label: string;
  disabled?: boolean;
  /** What the search box matches instead of the label (e.g. the name without a count). */
  searchText?: string;
}

interface Props
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "value" | "onChange" | "role" | "type" | "children"> {
  value: string;
  options: readonly DropdownOption[];
  /** Called only when a different value is picked. */
  onChange: (value: string) => void;
  /** Shown when no option has the current value. */
  placeholder?: string;
  /** A search box at the top of the menu that filters the options. */
  searchable?: boolean;
}

const MARGIN = 4;
const MAX_HEIGHT = 260;
const TYPE_AHEAD_MS = 700;

export function Dropdown({
  value,
  options,
  onChange,
  placeholder,
  searchable,
  className,
  disabled,
  onKeyDown,
  ...rest
}: Props) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [query, setQuery] = useState("");
  const [pos, setPos] = useState<{ left: number; top: number; minWidth: number; maxHeight: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const id = useId();

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => (o.searchText ?? o.label).toLowerCase().includes(q)) : options;
  }, [options, query]);
  const selected = options.find((o) => o.value === value);

  const close = (refocus = true) => {
    setOpen(false);
    setQuery("");
    if (refocus) triggerRef.current?.focus();
  };
  const openMenu = () => {
    if (disabled) return;
    setQuery("");
    setActive(options.findIndex((o) => o.value === value && !o.disabled));
    setOpen(true);
  };
  const pick = (o: DropdownOption) => {
    if (o.disabled) return;
    close();
    if (o.value !== value) onChange(o.value);
  };

  // Place the menu under the trigger (above when there's no room), inside the window.
  useLayoutEffect(() => {
    if (!open) return;
    const t = triggerRef.current?.getBoundingClientRect();
    const m = menuRef.current;
    if (!t || !m) return;
    const height = Math.min(m.scrollHeight, MAX_HEIGHT);
    const below = window.innerHeight - t.bottom - MARGIN;
    const above = t.top - MARGIN;
    const up = height > below && above > below;
    const maxHeight = Math.max(80, Math.min(MAX_HEIGHT, up ? above : below));
    const h = Math.min(height, maxHeight);
    const width = m.getBoundingClientRect().width;
    setPos({
      left: Math.max(MARGIN, Math.min(t.left, window.innerWidth - width - MARGIN)),
      top: up ? Math.max(MARGIN, t.top - h - 2) : t.bottom + 2,
      minWidth: t.width,
      maxHeight,
    });
  }, [open, shown.length]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const n = e.target as Node;
      if (!menuRef.current?.contains(n) && !triggerRef.current?.contains(n)) close(false);
    };
    const onScroll = (e: Event) => {
      if (!menuRef.current?.contains(e.target as Node)) close(false);
    };
    const off = () => close(false);
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", off);
    window.addEventListener("blur", off);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", off);
      window.removeEventListener("blur", off);
    };
  }, [open]);

  // Keep the highlighted option in view.
  useEffect(() => {
    if (open && active >= 0) menuRef.current?.querySelector(`[id="${id}-${active}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, active, id]);

  const step = (from: number, dir: 1 | -1) => {
    for (let i = 1; i <= shown.length; i++) {
      const j = (from + dir * i + shown.length * 2) % shown.length;
      if (!shown[j].disabled) return j;
    }
    return from;
  };

  /** Next option whose label starts with what was just typed. */
  const typeAhead = (key: string): number => {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at > TYPE_AHEAD_MS ? key : t.text + key;
    t.at = now;
    const text = t.text.toLowerCase();
    const cur = open ? active : shown.findIndex((o) => o.value === value);
    // One repeated letter cycles through the options starting with it.
    const cycle = text.length > 1 && [...text].every((c) => c === text[0]);
    const prefix = cycle ? text[0] : text;
    const start = cycle || text.length === 1 ? cur + 1 : cur;
    for (let i = 0; i < shown.length; i++) {
      const j = (start + i + shown.length) % shown.length;
      if (!shown[j].disabled && shown[j].label.toLowerCase().startsWith(prefix)) return j;
    }
    return -1;
  };

  function onKey(e: KeyboardEvent<HTMLElement>) {
    const fromSearch = e.target !== triggerRef.current;
    if (!open) {
      if (e.altKey && e.key === "ArrowDown") {
        e.preventDefault();
        openMenu();
        return;
      }
      onKeyDown?.(e as KeyboardEvent<HTMLButtonElement>);
      if (e.defaultPrevented) return;
      if (e.key === "Enter" || e.key === " " || (e.altKey && e.key === "ArrowUp")) {
        e.preventDefault();
        openMenu();
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const j = typeAhead(e.key);
        if (j >= 0 && shown[j].value !== value) onChange(shown[j].value);
      }
      return;
    }
    // Open: the menu owns every key, so the grid never sees them.
    e.stopPropagation();
    switch (e.key) {
      case "Escape":
        e.preventDefault();
        close();
        break;
      case "Tab":
        close(false);
        break;
      case "ArrowDown":
        e.preventDefault();
        setActive((a) => (a < 0 ? step(-1, 1) : step(a, 1)));
        break;
      case "ArrowUp":
        e.preventDefault();
        setActive((a) => (a < 0 ? step(0, -1) : step(a, -1)));
        break;
      case "Home":
        if (fromSearch) break;
        e.preventDefault();
        setActive(step(-1, 1));
        break;
      case "End":
        if (fromSearch) break;
        e.preventDefault();
        setActive(step(0, -1));
        break;
      case "Enter":
        e.preventDefault();
        if (shown[active]) pick(shown[active]);
        break;
      case " ":
        if (fromSearch) break;
        e.preventDefault();
        if (shown[active]) pick(shown[active]);
        break;
      default:
        if (!searchable && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const j = typeAhead(e.key);
          if (j >= 0) setActive(j);
        }
    }
  }

  const label = selected?.label ?? placeholder ?? "";
  return (
    <>
      <button
        {...rest}
        ref={triggerRef}
        type="button"
        role="combobox"
        value={value}
        className={`dropdown-trigger${className ? ` ${className}` : ""}`}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
        onClick={(e) => {
          rest.onClick?.(e);
          if (open) close();
          else openMenu();
        }}
        onKeyDown={onKey}
      >
        <span className={selected || !placeholder ? "dropdown-label" : "dropdown-label muted"}>{label || " "}</span>
        <span aria-hidden="true" className="dropdown-caret">
          ▾
        </span>
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="dropdown-menu"
            style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, minWidth: pos?.minWidth, maxHeight: pos?.maxHeight, visibility: pos ? "visible" : "hidden" }}
          >
            {searchable && (
              <input
                className="dropdown-search"
                aria-label="Search options"
                autoFocus
                autoComplete="off"
                spellCheck={false}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                onKeyDown={onKey}
              />
            )}
            <div id={`${id}-list`} role="listbox" aria-label={rest["aria-label"]}>
              {shown.map((o, i) => (
                <div
                  key={o.value}
                  id={`${id}-${i}`}
                  role="option"
                  data-value={o.value}
                  aria-selected={o.value === value}
                  aria-disabled={o.disabled || undefined}
                  className={`dropdown-option${i === active ? " active" : ""}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => !o.disabled && setActive(i)}
                  onClick={() => pick(o)}
                >
                  {o.label || " "}
                </div>
              ))}
              {shown.length === 0 && <div className="dropdown-empty muted">No matches</div>}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
