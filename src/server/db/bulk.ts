// SPDX-License-Identifier: FSL-1.1-MIT
// One UPDATE … FROM (VALUES …) for many rows instead of one statement per row, chunked so a statement stays small.
// `cols` names each per-row column (its database name) and SQL type; `set` adds columns every row gets; `where` still
// scopes the write (it may use the table's columns), so a row that changed hands meanwhile is left alone.
import { sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { DB } from "./index.ts";

type Tx = DB | Parameters<Parameters<DB["transaction"]>[0]>[0];
type Kind = "text" | "uuid" | "int";
export type Row = { id: string } & Record<string, string | number | null>;

const CHUNK = 500;
export async function updateRows(tx: Tx, table: PgTable, cols: Record<string, Kind>, rows: Row[], o: { set?: SQL[]; where?: SQL } = {}) {
  const names = Object.keys(cols);
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const values = sql.join(chunk.map((r) => sql`(${sql.join([sql`${r.id}::uuid`, ...names.map((n) => sql`${r[n] ?? null}::${sql.raw(cols[n] as Kind)}`)], sql`, `)})`), sql`, `);
    const set = sql.join([...names.map((n) => sql`${sql.identifier(n)} = v.${sql.identifier(n)}`), ...(o.set ?? [])], sql`, `);
    const alias = sql.join([sql`id`, ...names.map((n) => sql.identifier(n))], sql`, `);
    await tx.execute(sql`update ${table} set ${set} from (values ${values}) as v(${alias}) where ${table}.id = v.id${o.where ? sql` and ${o.where}` : sql``}`);
  }
}
