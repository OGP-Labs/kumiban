// SPDX-License-Identifier: FSL-1.1-MIT
// drizzle-kit: `npm run db:generate` writes a new SQL migration into drizzle/ from src/server/db/schema.ts.
import { defineConfig } from "drizzle-kit";
export default defineConfig({ dialect: "postgresql", schema: "./src/server/db/schema.ts", out: "./drizzle" });
