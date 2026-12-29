// SPDX-License-Identifier: FSL-1.1-MIT
// Inputs (prototype components/inputs.js): forms with inline errors, fields, password field, the designed Select.
import { enabledFrom } from "../lib/menu-keys.ts";
import { menuRoom } from "../lib/menu-room.ts";
import { Fragment, createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, InputHTMLAttributes, ReactNode } from "react";
import { ApiErr } from "../../integration/errors.ts";
import { Icon } from "./icons.tsx";

/* ---------- forms: inline errors under fields, aria-invalid/-describedby, focus the first invalid field ---------- */
export type Errors = Record<string, string>;
export const FormCtx = createContext<{ errors: Errors; prefix: string }>({ errors: {}, prefix: "f" });

export function useForm() {
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLFormElement>(null);
  const n = useRef(0);
  useEffect(() => {
    if (!Object.keys(errors).length) return;
    const el = ref.current?.querySelector<HTMLElement>("[aria-invalid=true]") ?? ref.current?.querySelector<HTMLElement>(".formerr");
    el?.focus();
  }, [errors]);
  // checks: field → message (or a falsy value when fine). fn throws ApiErr; its field (if any) gets the message.
  const run = useCallback(async (checks: Record<string, string | false | null | undefined>, fn: () => Promise<void>, fields?: string[]) => {
    const bad = Object.fromEntries(Object.entries(checks).filter(([, v]) => v)) as Errors;
    n.current++;
    if (Object.keys(bad).length) { setErrors(bad); return; }
    setErrors({}); setBusy(true);
    try { await fn(); } catch (e) {
      const err = e instanceof ApiErr ? e : new ApiErr(0, { message: "Something went wrong. Try again." });
      const f = err.field && (!fields || fields.includes(err.field)) ? err.field : "form";
      setErrors({ [f]: err.message });
    } finally { setBusy(false); }
  }, []);
  return { errors, setErrors, busy, ref, run };
}

export function Form({ form, onSubmit, children, className = "stack", prefix }: { form: ReturnType<typeof useForm>; onSubmit: () => void; children: ReactNode; className?: string; prefix?: string }) {
  const id = useId().replace(/:/g, "");
  const submit = (e: FormEvent) => { e.preventDefault(); onSubmit(); };
  return (
    <FormCtx.Provider value={{ errors: form.errors, prefix: prefix ?? id }}>
      <form ref={form.ref} className={className} onSubmit={submit} noValidate aria-busy={form.busy}>
        {form.errors.form && <div className="formerr" role="alert" tabIndex={-1}>{form.errors.form}</div>}
        {children}
      </form>
    </FormCtx.Provider>
  );
}

export type FieldProps = { name: string; label: ReactNode; hint?: ReactNode; note?: ReactNode; extra?: ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, "name">;
export function Field({ name, label, hint, note, extra, ...rest }: FieldProps) {
  const { errors, prefix } = useContext(FormCtx);
  const id = `${prefix}-${name}`, err = errors[name];
  const describedBy = err ? `${id}-err` : hint || note ? `${id}-hint` : undefined;
  return (
    <div className="f">
      <span className="row" style={{ justifyContent: "space-between" }}><label htmlFor={id}>{label}</label>{extra}</span>
      <input id={id} name={name} className="in" aria-invalid={err ? true : undefined} aria-describedby={describedBy} {...rest} />
      {hint && !err && <span id={`${id}-hint`} className="hint">{hint}</span>}
      {/* note: helper text inside the field as the prototype draws it (`<span class="t1 muted">` in `label.f`, so it keeps the label's weight) */}
      {note && !hint && !err && <span id={`${id}-hint`} className="t1 muted">{note}</span>}
      {err && <span id={`${id}-err`} className="ferr"><Icon n="alert" size={14} />{err}</span>}
    </div>
  );
}

export function PwField({ name, label, auto, extra, hint, show, setShow, ...rest }: { name: string; label: string; auto: string; extra?: ReactNode; hint?: ReactNode; show: boolean; setShow: (v: boolean) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, "name">) {
  const { errors, prefix } = useContext(FormCtx);
  const id = `${prefix}-${name}`, err = errors[name];
  const describedBy = err ? `${id}-err` : hint ? `${id}-hint` : undefined;
  return (
    <div className="f">
      <span className="row" style={{ justifyContent: "space-between" }}><label htmlFor={id}>{label}</label>{extra}</span>
      <span className="pw">
        <input id={id} name={name} className="in" type={show ? "text" : "password"} autoComplete={auto} aria-invalid={err ? true : undefined} aria-describedby={describedBy} {...rest} />
        <button type="button" className="pwt" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}>{show ? "Hide" : "Show"}</button>
      </span>
      {hint && !err && <span id={`${id}-hint`} className="sample">{hint}</span>}
      {err && <span id={`${id}-err`} className="ferr"><Icon n="alert" size={14} />{err}</span>}
    </div>
  );
}

export const val = (f: HTMLFormElement | null, name: string) => ((f?.elements.namedItem(name) as HTMLInputElement | null)?.value ?? "").trim();
export const raw = (f: HTMLFormElement | null, name: string) => (f?.elements.namedItem(name) as HTMLInputElement | null)?.value ?? "";
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* ---------- Select: a button + designed listbox (never the native dropdown) ---------- */
// Options may carry a lead (dot, avatar) and a sub line; `trigger` replaces the button's text (e.g. "To <project> ▾"),
// `bare` makes the button read as part of a sentence, `heading` and `footer` frame the menu. The button keeps
// aria-haspopup="listbox"; ↑/↓ move, Enter/Space pick, Esc closes, a typed letter jumps.
// group: a heading shown above the first option of each run with that group (like an <optgroup>); disabled: shown, not pickable (1.4.0)
// className: extra classes on the option row (1.21.1: the To picker's subagent rows, .tosub)
export interface SelectOption<T extends string> { value: T; label: string; sub?: ReactNode; lead?: ReactNode; group?: string; disabled?: boolean; className?: string; sep?: boolean }
export function Select<T extends string>({ value, options, onChange, label, disabled, small, bare, trigger, heading, footer, className = "", title, invalid, describedBy }: {
  value: T; options: SelectOption<T>[]; onChange: (v: T) => void; label: string; disabled?: boolean; small?: boolean; bare?: boolean
  trigger?: ReactNode; heading?: string; footer?: ReactNode; className?: string; title?: string; invalid?: boolean; describedBy?: string
}) {
  const [open, setOpen] = useState(false);
  const [act, setAct] = useState(0);
  const [up, setUp] = useState(false);
  const [room, setRoom] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null), menu = useRef<HTMLUListElement>(null), pop = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  // 1.24.1: the list is a manual popover (top layer), placed from the button's rect and kept there while anything scrolls
  // or the window resizes; it stays inside the Select in the DOM, so click-outside, Escape and the scoped styles still apply.
  useLayoutEffect(() => {
    const el = pop.current;
    if (!open || !el) return;
    if ("showPopover" in el && !el.matches(":popover-open")) el.showPopover(); // StrictMode runs this twice on one element
    const at = () => {
      const r = btn.current?.getBoundingClientRect(), doc = document.documentElement;
      if (!r) return;
      el.style.setProperty("--xw", `${r.width}px`); el.style.setProperty("--xb", `${r.bottom}px`); el.style.setProperty("--xu", `${doc.clientHeight - r.top}px`);
      el.style.setProperty("--xl", `${Math.min(r.left, Math.max(0, doc.clientWidth - el.offsetWidth - 16))}px`);
    };
    at();
    window.addEventListener("scroll", at, true); window.addEventListener("resize", at);
    return () => { window.removeEventListener("scroll", at, true); window.removeEventListener("resize", at); };
  }, [open]);
  useEffect(() => { if (open) menu.current?.querySelector(`[data-i="${act}"]`)?.scrollIntoView({ block: "nearest" }); }, [open, act]);
  const show = () => {
    const r = btn.current?.getBoundingClientRect();
    const h = Math.min(320, (options.some((o) => o.sub) ? 56 : 34) * options.length + 20 + (heading ? 28 : 0) + (footer ? 48 : 0));
    // 1.24.1: the list is drawn in the top layer, so only the window limits it (lib/menu-room.ts)
    if (r) { const m = menuRoom(r, window.innerHeight, h); setUp(m.up); setRoom(m.room); }
    setAct(Math.max(0, options.findIndex((o) => o.value === value))); setOpen(true);
  };
  const pick = (i: number) => { const o = options[i]; if (o?.disabled) return; if (o) onChange(o.value); setOpen(false); btn.current?.focus(); };
  const key = (e: React.KeyboardEvent) => {
    if (!open) { if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); show(); } return; }
    if (e.key === "ArrowDown") { e.preventDefault(); setAct((a) => enabledFrom(options, a + 1, 1, a)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAct((a) => enabledFrom(options, a - 1, -1, a)); }
    else if (e.key === "Home" || e.key === "End") { e.preventDefault(); setAct((a) => (e.key === "Home" ? enabledFrom(options, 0, 1, a) : enabledFrom(options, options.length - 1, -1, a))); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(act); }
    else if (e.key === "Escape" || e.key === "Tab") { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); } setOpen(false); }
    else if (e.key.length === 1) { const i = options.findIndex((o) => o.label.toLowerCase().startsWith(e.key.toLowerCase())); if (i >= 0) setAct(i); }
  };
  const cur = options.find((o) => o.value === value);
  const rich = options.some((o) => o.sub || o.lead);
  return (
    <div className={`xsel${bare ? " bare" : ""} ${className}`} ref={box}>
      <button ref={btn} type="button" className={bare ? "xbare" : `in${small ? " sm" : ""}`} aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${cur?.label ?? ""}`} aria-controls={open ? id : undefined}
        aria-activedescendant={open ? `${id}-${act}` : undefined} disabled={disabled} title={title} aria-invalid={invalid || undefined} aria-describedby={describedBy} onClick={() => (open ? setOpen(false) : show())} onKeyDown={key}>
        {trigger ?? <span>{cur?.label}</span>}<Icon n="chev" size={bare ? 12 : 14} />
      </button>
      {open && (
        <div ref={pop} popover="manual" className={`xmenu xtop${up ? " up" : ""}${rich ? " rich" : ""}`} style={room ? { maxHeight: Math.min(320, room) } : undefined}>
          {heading && <div className="xhead" aria-hidden="true">{heading}</div>}
          <ul ref={menu} role="listbox" id={id} aria-label={heading ?? label}>
            {options.map((o, i) => (<Fragment key={o.value}>
              {o.group && o.group !== options[i - 1]?.group && <li role="presentation" className="xgrp">{o.group}</li>}
              <li id={`${id}-${i}`} data-i={i} role="option" aria-selected={o.value === value} aria-disabled={o.disabled || undefined} className={`${i === act ? "act" : ""}${o.disabled ? " off" : ""}${o.className ? ` ${o.className}` : ""}`} onMouseEnter={() => setAct(i)} onMouseDown={(e) => { e.preventDefault(); pick(i); }}>
                {o.lead}{o.sub ? <span className="xtx"><b>{o.label}</b>{o.sub}</span> : o.label}{o.value === value && <span className="end"><Icon n="check" size={14} /></span>}
              </li>
              {o.sep && <li role="separator" className="sep" />}
            </Fragment>))}
          </ul>
          {footer && <div className="xfoot">{footer}</div>}
        </div>
      )}
    </div>
  );
}
