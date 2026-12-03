import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useAnchoredPopover } from "./useAnchoredPopover.js";
import { matchesPersonQuery } from "./person-search.js";
import "./select.css";

export interface SelectOption { value: string; label: string; description?: string; group?: string; count?: number; icon?: ReactNode; disabled?: boolean }
export type SelectProps = {
  id: string;
  label: string;
  options: readonly SelectOption[];
  placeholder?: string;
  emptyMessage?: string;
  searchable?: boolean;
  required?: boolean;
  invalid?: boolean;
  disabled?: boolean;
  menuMinWidth?: number;
  selectionUnit?: string;
  selectionSummary?: string;
  removableTags?: boolean;
  /** tags 模式「+」按钮与标签占位的可访问文案，默认沿用人员多选。 */
  addLabel?: string;
} & ({ multiple: true; value: readonly string[]; onChange: (value: string[]) => void } | { multiple?: false; value: string; onChange: (value: string) => void });

export function Select(props: SelectProps) {
  const { id, label, options, searchable, disabled } = props;
  const addLabel = props.addLabel ?? "添加人员";
  const [open, setOpen] = useState(false), [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  const tagControl = useRef<HTMLDivElement>(null);
  const initialDirection = useRef("ArrowDown");
  const selected = props.multiple ? props.value : props.value ? [props.value] : [];
  const tags = props.multiple && props.removableTags;
  const labels = selected.map(value => options.find(option => option.value === value)?.label).filter(Boolean).join("、");
  const matches = options.filter(option => matchesPersonQuery(query, option.label, option.description));
  const groups = [...new Set(matches.map(option => option.group))].map(label => {
    const options = matches.filter(option => option.group === label);
    return { label, options, count: options.every(option => option.count !== undefined) ? options.reduce((sum, option) => sum + option.count!, 0) : undefined };
  });
  const close = (restoreFocus = false) => { setOpen(false); if (restoreFocus) trigger.current?.focus({ preventScroll: true }); };
  useAnchoredPopover(open, root, tags ? tagControl : trigger, menu, close, { minWidth: props.menuMinWidth });
  useLayoutEffect(() => {
    if (!open) return;
    if (searchable) search.current?.focus({ preventScroll: true });
    else {
      const choices = [...menu.current!.querySelectorAll<HTMLElement>("[role=option]:not(:disabled)")];
      const selectedOption = choices.find(option => option.getAttribute("aria-selected") === "true");
      const choice = selectedOption ?? (initialDirection.current === "ArrowUp" ? choices.at(-1) : choices[0]);
      (choice ?? menu.current)?.focus({ preventScroll: true });
      const list = menu.current!.querySelector<HTMLElement>("[role=listbox]");
      if (choice && list) {
        const item = choice.getBoundingClientRect(), bounds = list.getBoundingClientRect();
        // Reveal the focused option inside the menu without moving the page or dialog.
        if (item.top < bounds.top) list.scrollTop += item.top - bounds.top;
        else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom;
      }
    }
  }, [open, searchable]);
  useLayoutEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  const choose = (value: string) => {
    if (disabled) return;
    if (props.multiple) props.onChange(selected.includes(value) ? selected.filter(item => item !== value) : [...selected, value]);
    else { props.onChange(value); close(true); }
  };
  const openPicker = () => {
    if (disabled) return;
    setQuery(""); setOpen(true);
  };
  const keyDown = (event: KeyboardEvent) => {
    if (event.target === search.current && event.key === "Enter") { event.preventDefault(); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) || (event.target === search.current && ["Home", "End"].includes(event.key))) return;
    event.preventDefault();
    const items = [...menu.current!.querySelectorAll<HTMLElement>("[role=option]")].filter(item => !item.matches(":disabled")), index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : event.key === "ArrowDown" ? Math.min(items.length - 1, index + 1) : Math.max(0, index - 1);
    items[next]?.focus();
  };
  const triggerButton = <button ref={trigger} type="button" className="custom-select-trigger" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}-options`} aria-labelledby={`${id}-label ${id}-value`} aria-required={props.required || undefined} aria-invalid={props.invalid || undefined} data-empty={!labels} title={tags ? addLabel : labels}
        onClick={() => { if (open) close(); else { setQuery(""); setOpen(true); } }} onKeyDown={event => { if (["ArrowDown", "ArrowUp"].includes(event.key)) { event.preventDefault(); initialDirection.current = event.key; setQuery(""); setOpen(true); } }}>
        {!props.multiple && options.find(option => option.value === props.value)?.icon}{tags && <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>}<span id={`${id}-value`}>{tags ? addLabel : labels || props.placeholder || `选择${label}`}</span>
      </button>;
  return <div className={`select-field${searchable ? " personnel-field" : ""}`}>
    <span id={`${id}-label`}>{label}{searchable && <small>{props.multiple ? "可多选" : props.required ? "必选" : ""}</small>}</span>
    <div ref={root} className={`custom-select react-select${searchable ? " personnel-picker" : ""}${open ? " open" : ""}`} id={`${id}-select`}>
      <input type="hidden" id={id} value={props.multiple ? JSON.stringify(props.value) : props.value} />
      {tags ? <div ref={tagControl} className="select-tag-control" data-disabled={disabled || undefined}
        onClick={event => {
          if (event.target instanceof Element && event.target.closest("button")) return;
          openPicker();
        }}>
        <div className="select-selected-tags">{!selected.length && <span className="select-tag-placeholder">{props.placeholder || addLabel}</span>}{selected.map(value => {
          const option = options.find(item => item.value === value);
          return <span className="select-selected-tag" key={value} title={[option?.label ?? value, option?.description].filter(Boolean).join(" · ")}><span>{option?.label ?? value}</span><button type="button" disabled={disabled} aria-label={`移除${option?.label ?? value}`} onClick={() => { if (props.multiple) props.onChange(selected.filter(item => item !== value)); trigger.current?.focus({ preventScroll: true }); }}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg></button></span>;
        })}</div>
        {triggerButton}
      </div> : triggerButton}
      <div ref={menu} className={`select-popover${searchable ? " personnel-menu" : " custom-select-menu"}`} popover="manual" data-dialog-popup aria-hidden={!open} inert={!open} tabIndex={-1} onKeyDown={keyDown}>
        {searchable && <div className="personnel-search"><input ref={search} type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索姓名或拼音" aria-label={`搜索${label}`} autoComplete="off" /></div>}
        <div className={`select-options${searchable ? " personnel-options" : ""}`} id={`${id}-options`} role="listbox" aria-labelledby={`${id}-label`} aria-multiselectable={props.multiple || undefined}>
          {groups.map(group => <div key={group.label ?? ""} role={group.label ? "group" : "presentation"} aria-label={group.label} aria-description={group.label && group.count !== undefined ? `${group.count} 项` : undefined}>
            {group.label && <div className="select-group-label" aria-hidden="true"><span>{group.label}</span>{group.count !== undefined && <small className="select-group-count">{group.count}</small>}</div>}
            {group.options.map(option => <button key={option.value} type="button" className={`${searchable ? "personnel-option" : "custom-select-option"}${selected.includes(option.value) ? " selected" : ""}`} role="option" tabIndex={-1} data-value={option.value} data-person-id={searchable ? option.value : undefined} aria-selected={selected.includes(option.value)} aria-description={option.count !== undefined ? `${option.count} 项` : undefined} disabled={option.disabled} title={option.label} onClick={() => choose(option.value)}>{option.icon}<span className="select-option-copy"><span>{option.label}</span>{option.description && <small>{option.description}</small>}</span>{option.count !== undefined && <small className="select-option-count" aria-hidden="true">{option.count}</small>}</button>)}
          </div>)}
          {!matches.length && <p className="personnel-picker-empty">{options.length ? "没有匹配的人员" : props.emptyMessage || "暂无可选项"}</p>}
        </div>
        {searchable && <div className="personnel-menu-foot"><span className="personnel-selection-count">{props.selectionSummary ?? `已选 ${selected.length} ${props.selectionUnit || "项"}`}</span><button type="button" data-personnel-clear disabled={!selected.length} onClick={() => { if (props.multiple) props.onChange([]); else props.onChange(""); }}>清空</button><button type="button" data-personnel-done onClick={() => close(true)}>完成</button></div>}
      </div>
    </div>
  </div>;
}
