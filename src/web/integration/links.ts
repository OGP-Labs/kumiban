// SPDX-License-Identifier: FSL-1.1-MIT
// Data for the web app: link previews. One function per API call; screens in src/web/ui call these and never
// build request paths themselves (docs/web-structure.md). Request shapes match the API exactly.
import { post } from "./api.ts";

export const loadLinkPreviews = <T = unknown>(b?: unknown) => post<T>("/links", b);
