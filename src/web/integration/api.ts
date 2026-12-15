// SPDX-License-Identifier: FSL-1.1-MIT
// The API client (internal to src/web/integration: screens call the data modules instead). Errors arrive as
// {error:{code,message,field,requestId}} (src/server/app.ts) and become ApiErr (integration/errors.ts).
import { ApiErr } from "./errors.ts";
import type { Attachment, Boot, Config, Me, Upload } from "./types.ts";

let bootTaken = false;
export function takeBoot(doc: Pick<Document, "getElementById"> | undefined = typeof document === "undefined" ? undefined : document): Boot | null {
  if (bootTaken) return null;
  bootTaken = true;
  const el = doc?.getElementById("boot");
  if (!el?.textContent) return null;
  try { return validBoot(JSON.parse(el.textContent)); } catch { return null; }
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export function validBoot(v: unknown): Boot | null {
  if (!isObj(v) || !isObj(v.config) || typeof v.config.setupNeeded !== "boolean" || typeof v.config.allowSignup !== "boolean") return null;
  if (v.me === null) return { config: v.config as unknown as Config, me: null };
  if (!isObj(v.me) || !isObj(v.me.user) || typeof v.me.user.id !== "string" || !Array.isArray(v.me.workspaces) || !isObj(v.me.config)) return null;
  return { config: v.config as unknown as Config, me: v.me as unknown as Me };
}

// app-wide reactions: maintenance and a session that ended while the app was open
type Listener = (e: ApiErr) => void;
const listeners = new Set<Listener>();
export const onApiError = (l: Listener) => { listeners.add(l); return () => { listeners.delete(l); }; };

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api${path}`, { method, credentials: "same-origin", headers: body === undefined ? {} : { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  } catch {
    throw new ApiErr(0, { code: "offline", message: "Can't reach Kumiban. Check your connection and try again." });
  }
  const json = (await r.json().catch(() => null)) as { error?: Record<string, string> } | null;
  if (!r.ok) {
    // SPEC §11c: people get one calm wording for "too many requests"
    const err = new ApiErr(r.status, r.status === 429 ? { ...(json?.error ?? {}), code: "rate_limited", message: "You’re going a bit fast. Wait a few seconds and try again." } : json?.error ?? { code: "server_error", message: "Something went wrong." });
    listeners.forEach((l) => l(err));
    throw err;
  }
  return json as T;
}
export const get = <T,>(p: string) => api<T>("GET", p);
export const post = <T,>(p: string, b: unknown = {}) => api<T>("POST", p, b);
export const patch = <T,>(p: string, b: unknown) => api<T>("PATCH", p, b);
export const del = <T,>(p: string, b?: unknown) => api<T>("DELETE", p, b);

export const put = <T,>(p: string, b: unknown = {}) => api<T>("PUT", p, b);

// upload a file: ask for a signed URL, PUT the bytes there, then confirm (the server checks the size)
// (XHR, not fetch, for upload progress: onProgress gets 0–1 as the bytes go)
// signal: × on an upload chip cancels it (the XHR is aborted; the pending attachment row is left for the server's sweep)
export interface UploadOptions { onProgress?: (done: number) => void; forComment?: boolean; signal?: AbortSignal }
export async function uploadFile(start: string, file: File, o: UploadOptions = {}): Promise<Attachment> {
  const s = await post<Upload>(start, { fileName: file.name, mime: file.type, size: file.size, ...(o.forComment ? { forComment: true } : {}) });
  await new Promise<void>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(s.upload.method, s.upload.url);
    for (const [k, v] of Object.entries(s.upload.headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => { if (e.lengthComputable && e.total) o.onProgress?.(e.loaded / e.total); };
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new ApiErr(x.status, { code: "upload_failed", message: `Couldn't upload “${file.name}”.` })));
    x.onerror = () => reject(new ApiErr(0, { code: "offline", message: `Couldn't upload “${file.name}”. Check your connection and try again.` }));
    x.onabort = () => reject(new ApiErr(0, { code: "cancelled", message: "Upload cancelled." }));
    if (o.signal?.aborted) { reject(new ApiErr(0, { code: "cancelled", message: "Upload cancelled." })); return; }
    o.signal?.addEventListener("abort", () => x.abort(), { once: true });
    x.send(file);
  });
  return (await post<{ attachment: Attachment }>(`/attachments/${s.attachment.id}/complete`)).attachment;
}
