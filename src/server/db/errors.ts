// SPDX-License-Identifier: FSL-1.1-MIT
// Postgres error codes as node-postgres and PGlite raise them (drizzle may wrap the driver error in `cause`).
export function pgCode(e: unknown): string | undefined {
  const x = e as { code?: unknown; cause?: { code?: unknown } } | null;
  const c = x?.code ?? x?.cause?.code;
  return typeof c === "string" ? c : undefined;
}
const constraintOf = (e: unknown): string => {
  const x = e as { constraint?: unknown; cause?: { constraint?: unknown }; message?: unknown } | null;
  return String(x?.constraint ?? x?.cause?.constraint ?? x?.message ?? "");
};
// unique_violation; with a constraint name, only a violation of that constraint
export const isUniqueViolation = (e: unknown, constraint?: string) => pgCode(e) === "23505" && (!constraint || constraintOf(e).includes(constraint));
// foreign_key_violation
export const isForeignKeyViolation = (e: unknown) => pgCode(e) === "23503";
