// SPDX-License-Identifier: FSL-1.1-MIT
// Query metering: how many queries a request ran and how many rows they returned, for its request log line
// (src/server/observe.ts). Nothing leaves the server; the counts only go to the log.
import { AsyncLocalStorage } from "node:async_hooks";

export interface Meter { queries: number; rows: number; tool: string | null }
const store = new AsyncLocalStorage<Meter>();

export const newMeter = (): Meter => ({ queries: 0, rows: 0, tool: null });
// runs fn with m as the current request's meter
export const metered = <T>(m: Meter, fn: () => T): T => store.run(m, fn);
// the current request's meter, if any (none in job runners and at startup)
export const currentMeter = (): Meter | undefined => store.getStore();
// names what the request did, for the log line (an MCP request names its tools)
export function meterTool(name: string) {
  const m = store.getStore();
  if (m) m.tool = m.tool ? `${m.tool},${name}`.slice(0, 200) : name;
}

type Result = { rows?: unknown[]; rowCount?: number | null };
const rowsOf = (r: unknown): number => Array.isArray(r) ? r.reduce((n: number, x) => n + rowsOf(x), 0) : (r as Result | null)?.rows?.length ?? 0;
// wraps a node-postgres client's query() (promise or callback style) so each query counts toward the meter of the
// request that ran it. pg-pool's own pool.query() calls client.query() with a callback, so both styles are counted.
type Queryable = { query: (...args: unknown[]) => unknown };
export function meterClient<C>(client: C): C {
  const c = client as unknown as Queryable;
  const query = c.query.bind(c);
  c.query = (...args: unknown[]) => {
    const m = store.getStore();
    if (!m) return query(...args);
    m.queries++;
    const cb = args[args.length - 1];
    if (typeof cb === "function") {
      args[args.length - 1] = (err: unknown, res: unknown) => { if (!err) m.rows += rowsOf(res); (cb as (e: unknown, r: unknown) => void)(err, res); };
      return query(...args);
    }
    const out = query(...args);
    if (out && typeof (out as Promise<unknown>).then === "function") (out as Promise<unknown>).then((res) => { m.rows += rowsOf(res); }, () => {});
    return out;
  };
  return client;
}
