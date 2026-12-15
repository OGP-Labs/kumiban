// SPDX-License-Identifier: FSL-1.1-MIT
// Data for the web app: answering an agent's proposal. One function per API call; screens in src/web/ui call these and never
// build request paths themselves (docs/web-structure.md). Request shapes match the API exactly.
import { post } from "./api.ts";

export const answerProposal = <T = unknown>(proposal: string | number, action: string, b?: unknown) => post<T>(`/proposals/${proposal}/${action}`, b);
