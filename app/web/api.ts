import { createContext, useContext } from 'react';
import type { AppState, Job, JobInput, MediaTask, Op, Project, TaskKind } from '../shared/types.ts';

export async function api<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let r: Response;
  const file = body instanceof Blob;
  try {
    r = await fetch(`/api/${path}`, { method, signal, headers: { 'x-director': '1', ...(body !== undefined && { 'content-type': file ? 'application/octet-stream' : 'application/json' }) }, body: body === undefined ? undefined : file ? body : JSON.stringify(body) });
  } catch { throw new Error('導演台沒有回應，請確認程式視窗還開著'); }
  const data = await r.json().catch(() => ({ error: '導演台回應不正確' }));
  if (!r.ok) throw new Error(data.error);
  return data;
}
export const projectPath = (folder: string) => `projects/${encodeURIComponent(folder)}`;
export const libFile = (f: string) => `/files/lib/${encodeURIComponent(f)}`;
export const snapFile = (folder: string, f: string) => `/files/project/${encodeURIComponent(folder)}/${encodeURIComponent(f)}`;

export const shotFile = (folder: string, id: string, f: string) => `/files/shot/${encodeURIComponent(folder)}/${id}/${f}`;

export const assetFile = (folder: string, f: string) => `/files/asset/${encodeURIComponent(folder)}/${encodeURIComponent(f)}`;
export const renderFile = (folder: string, f: string) => `/files/render/${encodeURIComponent(folder)}/${encodeURIComponent(f)}`;

interface AppContext { state: AppState; setState(s: AppState): void; toast(m: string): void; attempt<T>(fn: () => Promise<T>): Promise<T | null> }
export const App = createContext<AppContext>(null!);
export const useApp = () => useContext(App);

interface ProjectContext {
  p: Project;
  /** 送出一個修改；失敗時顯示原因並回傳 null */
  op(o: Op, done?: string): Promise<Project | null>;
  reload(): Promise<void>;
  jobs: Job[];
  startJob(i: JobInput): Promise<boolean>;
  dropJob(id: string): void;
  /** 人聲與動畫的製作工作 */
  tasks: MediaTask[];
  startTask(kind: TaskKind, ids: string[], note?: string, look?: boolean): Promise<boolean>;
  /** 一鍵製作 */
  startAuto(ids: string[], redo: boolean): Promise<boolean>;
  refreshTasks(): Promise<void>;
}
export const ProjectCtx = createContext<ProjectContext>(null!);
export const useProject = () => useContext(ProjectCtx);
export const go = (hash: string) => { location.hash = hash; };
export const link = (folder: string, page: string) => `#/p/${encodeURIComponent(folder)}/${page}`;
export const when = (iso: string) => { const d = new Date(iso), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
