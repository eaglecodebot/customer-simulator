"use client";

import {LoaderCircle, Plus, X} from "lucide-react";
import {type ReactNode, useEffect, useState} from "react";
import {api, ApiError, label} from "@/lib/api";

export type Notify = (message: string, failure?: boolean) => void;
export type Changed = () => void;
export function useData<T>(path: string | null, revision: number, notify?: Notify) {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    if (!path) return;
    let live = true;
    api<T>(path).then(data => {if (live) setValue(data);}).catch(error => {
      if (live && !(error instanceof ApiError && error.status === 401)) notify?.(error.message, true);
    });
    return () => {live = false;};
  }, [path, revision, notify]);
  return value;
}
export function Status({value}: {value: string}) {
  const tone = /^(active|resolved|healthy|completed|online|sent|ready|ok|enabled)$/.test(value) ? "good"
    : /^(failed|offline|uncertain|revoked|cooldown|degraded|stopped)$/.test(value) ? "bad"
    : /^(paused|approval|queued|partial|claimed|takeover)$/.test(value) ? "warn" : "neutral";
  return <span className={`status ${tone}`}><i />{label(value)}</span>;
}
export function Pending() {
  return <div className="empty"><LoaderCircle className="animate-spin" size={18} /> Loading workspace…</div>;
}
export function Empty({children}: {children: ReactNode}) {
  return <div className="empty">{children}</div>;
}
export function Panel({title, action, children}: {title: string; action?: ReactNode; children: ReactNode}) {
  return <section className="panel"><div className="panel-title"><h2>{title}</h2>{action}</div>{children}</section>;
}
export function Create({children, onClick}: {children: ReactNode; onClick: () => void}) {
  return <button className="primary" onClick={onClick}><Plus size={16}/>{children}</button>;
}
export function Drawer({title, close, children}: {title: string; close: () => void; children: ReactNode}) {
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {if (event.key === "Escape") close();};
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [close]);
  return <div className="overlay" onClick={close}><section className="drawer" aria-modal="true" role="dialog"
    aria-label={title} onClick={event => event.stopPropagation()}>
    <div className="drawer-title"><h2>{title}</h2><button className="icon" onClick={close} aria-label="Close"><X size={20}/></button></div>
    {children}
  </section></div>;
}
export function Field({label: text, children}: {label: string; children: ReactNode}) {
  return <label className="field"><span>{text}</span>{children}</label>;
}
export function Toggle({label: text, value, set}: {label: string; value: boolean; set: (value: boolean) => void}) {
  return <label className="toggle"><input type="checkbox" checked={value} onChange={event => set(event.target.checked)}/>{text}</label>;
}
