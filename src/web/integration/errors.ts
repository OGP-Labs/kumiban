// SPDX-License-Identifier: FSL-1.1-MIT
// API errors arrive as {error:{code,message,field,requestId}} (src/server/app.ts).

// an API error's message for the person, or the fallback for anything else (network down, a bug)
export const errMsg = (e: unknown, fallback: string) => (e instanceof ApiErr ? e.message : fallback);
export class ApiErr extends Error {
  status: number; code: string; field: string | undefined; requestId: string | undefined; extra: Record<string, unknown>;
  constructor(status: number, e: { code?: string; message?: string; field?: string; requestId?: string; [k: string]: unknown }) {
    super(e.message || "Something went wrong.");
    this.status = status; this.code = e.code || "error"; this.field = e.field; this.requestId = e.requestId; this.extra = e;
  }
}
