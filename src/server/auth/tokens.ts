// SPDX-License-Identifier: FSL-1.1-MIT
// Random tokens for cookies and links. Only their SHA-256 is stored.
import crypto from "node:crypto";

export const newToken = (bytes = 32): string => crypto.randomBytes(bytes).toString("base64url");
export const hashToken = (token: string): string => crypto.createHash("sha256").update(token).digest("hex");
