// SPDX-License-Identifier: FSL-1.1-MIT
// The signed-in session every screen reads: public config, the person (null when signed out), reload and setMe.
// integration/app.tsx provides it.
import { createContext, useContext } from "react";
import type { Config, Me } from "./types.ts";

export interface Session { config: Config; me: Me | null | undefined; reload: () => Promise<Me | null>; setMe: (m: Me | null) => void }
export const SessionCtx = createContext<Session | null>(null);
export const useSession = () => useContext(SessionCtx) as Session;

// the current page, to come back to after signing in
export const here = (l: { pathname: string; search: string }) => encodeURIComponent(l.pathname + l.search);
