import { useEffect, useId, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { STATUS_NAMES } from '../shared/rules.ts';
import type { ReviewStatus } from '../shared/types.ts';

const PATHS = {
  pending: <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="2" />,
  needs_changes: <><path d="M8 1.5L15 14H1Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /><path d="M8 6v4M8 11.4v1" stroke="currentColor" strokeWidth="1.8" /></>,
  approved: <><circle cx="8" cy="8" r="7" fill="currentColor" /><path d="M4.5 8.2L7 10.6L11.5 5.6" fill="none" stroke="#191919" strokeWidth="1.9" /></>,
  unknown: <path d="M3 8H13" stroke="currentColor" strokeWidth="2" />,
  up: <path d="M3 10L8 5L13 10" fill="none" stroke="currentColor" strokeWidth="2" />,
  down: <path d="M3 6L8 11L13 6" fill="none" stroke="currentColor" strokeWidth="2" />,
};
export const Icon = ({ name }: { name: keyof typeof PATHS }) => <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">{PATHS[name]}</svg>;
export const Slate = () => <svg viewBox="0 0 24 24" width="22" aria-hidden="true"><path d="M3 10H21V20H3Z" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M3 10L2 6L20 2L21 6Z" fill="currentColor" /></svg>;
export const Status = ({ s, children }: { s: ReviewStatus; children?: ReactNode }) => <span className={`st ${s}`}><Icon name={s} />{children ?? STATUS_NAMES[s]}</span>;

export function Head({ title, desc, children }: { title: ReactNode; desc?: ReactNode; children?: ReactNode }) {
  return <div className="head"><div><h1>{title}</h1>{desc && <p>{desc}</p>}</div><div className="row">{children}</div></div>;
}
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;

/** 對話框；onSubmit 回傳 false 時保持開啟 */
export function Dialog({ title, children, submit, onSubmit, onClose, wide, disabled, danger, extra }: { title: string; children: ReactNode; submit?: string; onSubmit?: () => Promise<unknown> | unknown; onClose: () => void; wide?: boolean; disabled?: boolean; danger?: boolean; /** 放在取消與送出之間的按鈕 */ extra?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId(), [busy, setBusy] = useState(false);
  useEffect(() => { const d = ref.current!; if (!d.open) { d.showModal(); d.querySelector<HTMLElement>('[data-focus]')?.focus(); } return () => d.close(); }, []);
  const send = async (e: FormEvent) => {
    e.preventDefault(); e.stopPropagation();
    if (busy || disabled || !onSubmit) return;
    setBusy(true);
    try { if ((await onSubmit()) !== false) onClose(); } finally { setBusy(false); }
  };
  return (
    <dialog ref={ref} className={wide ? 'wide' : ''} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}>
      <form onSubmit={send}>
        <h2 id={id}>{title}</h2>
        <div className="stack">{children}</div>
        <div className="foot">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>{submit ? '取消' : '關閉'}</button>
          {extra}
          {submit && <button className="btn pri" disabled={busy || disabled} data-danger={danger || undefined}>{busy && <span className="spin" />}{submit}</button>}
        </div>
      </form>
    </dialog>
  );
}

/** 停止輸入 0.8 秒或離開欄位時自動儲存；離開頁面前也會存 */
export function AutoText({ value, save, multiline, ...rest }: { value: string; save: (v: string) => void; multiline?: boolean } & Omit<InputHTMLAttributes<HTMLInputElement & HTMLTextAreaElement>, 'value' | 'onChange'>) {
  const [text, setText] = useState(value), latest = useRef({ text, value, save }), focus = useRef(false);
  latest.current = { text, value, save };
  const flush = () => { const l = latest.current; if (l.text !== l.value) l.save(l.text); };
  useEffect(() => { if (!focus.current) setText(value); }, [value]);
  useEffect(() => { if (text === value) return; const t = setTimeout(flush, 800); return () => clearTimeout(t); }, [text]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (latest.current.text !== latest.current.value) { flush(); e.preventDefault(); } };
    addEventListener('beforeunload', warn);
    return () => { removeEventListener('beforeunload', warn); flush(); };
  }, []);
  const props = { ...rest, value: text, onFocus: () => { focus.current = true; }, onBlur: () => { focus.current = false; flush(); }, onChange: (e: { target: { value: string } }) => setText(e.target.value) };
  return multiline ? <textarea {...props} /> : <input type="text" {...props} />;
}

export function pickFile(accept: string, multiple = false): Promise<File[]> {
  return new Promise((ok) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept; i.multiple = multiple;
    i.onchange = () => ok([...(i.files ?? [])]); i.oncancel = () => ok([]);
    i.click();
  });
}
export const newId = () => crypto.randomUUID().slice(0, 8);
