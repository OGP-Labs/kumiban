// SPDX-License-Identifier: FSL-1.1-MIT
// Short addresses in the app (1.2.0; src/web/integration/paths.ts): /w/<ws>/b/<PREFIX>/<slug> opens a board, and D-12 / agent
// slugs resolve to ids within the workspace that is open. 1.3.2: an address with a uuid is not found (the server's
// /workspaces/:id/resolve/* routes, which answer 404 for anything this person can't see).
import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { ApiErr } from "./errors.ts";
import { get } from "./api.ts";
import type { BoardRef } from "./types.ts";
import { DECISION_RE, boardHref, isUuid } from "./paths.ts";
import { useBoards } from "../ui/boards.tsx";
import { BoardScreen } from "../ui/board.tsx";
import { Loading, NotFoundBody } from "../ui/system.tsx";
import { LoadError } from "../ui/loading.tsx";
import { wsBase } from "./ws-path.ts";

// /app/b/<PREFIX>/<slug>: the prefix decides; a wrong or old slug, or an old prefix, is corrected in place
export function BoardRoute() {
  const { prefix = "", slug = "" } = useParams();
  const { ws } = useBoards();
  const loc = useLocation(), nav = useNavigate();
  const [id, setId] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let live = true;
    setMissing(false);
    get<{ board: { id: string; prefix: string; name: string; slug: string } }>(`/workspaces/${ws.id}/resolve/board/${encodeURIComponent(prefix)}?slug=${encodeURIComponent(slug)}`).then((r) => {
      if (!live) return;
      setId(r.board.id);
      const want = boardHref(r.board);
      if (decodeURIComponent(loc.pathname) !== want) nav(`${want}${loc.search}`, { replace: true });
    }, () => { if (live) { setId(null); setMissing(true); } });
    return () => { live = false; };
  }, [ws.id, prefix, slug]); // eslint-disable-line react-hooks/exhaustive-deps
  if (missing) return <NotFoundBody inApp />;
  return id ? <BoardScreen id={id} /> : <Loading />;
}

// an agent by slug (Manage page, chat): the id, and the address corrected to the slug; a uuid is not found (1.3.2)
export function useAgentRef(ws: string, raw: string, path: (slug: string) => string) {
  const nav = useNavigate(), loc = useLocation();
  const [id, setId] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (!raw) { setId(null); return; }
    if (isUuid(raw)) { setId(null); setMissing(true); return; }
    let live = true;
    setMissing(false);
    get<{ agent: { id: string; slug: string } }>(`/workspaces/${ws}/resolve/agent/${encodeURIComponent(raw)}`).then((r) => {
      if (!live) return;
      setId(r.agent.id);
      if (raw !== r.agent.slug) nav(`${path(r.agent.slug)}${loc.search}`, { replace: true });
    }, (e) => { if (live && e instanceof ApiErr && e.status === 404) { setId(null); setMissing(true); } });
    return () => { live = false; };
  }, [ws, raw]); // eslint-disable-line react-hooks/exhaustive-deps
  return { id, missing };
}

// a decision by D-12: the id (a uuid in the address is not found, 1.3.2)
export function useDecisionRef(ws: string, raw: string) {
  const nav = useNavigate(), loc = useLocation();
  const [hit, setHit] = useState<{ raw: string; id: string | null }>({ raw: "", id: null });
  useEffect(() => {
    if (!raw) return;
    if (!DECISION_RE.test(raw)) { setHit({ raw, id: null }); return; }
    let live = true;
    get<{ decision: { id: string; ref: string | null } }>(`/workspaces/${ws}/resolve/decision/${encodeURIComponent(raw)}`).then((r) => {
      if (!live) return;
      setHit({ raw, id: r.decision.id });
      if (r.decision.ref && raw !== r.decision.ref) nav(`${wsBase()}/decisions/${r.decision.ref}${loc.search}`, { replace: true });
    }, () => { if (live) setHit({ raw, id: null }); });
    return () => { live = false; };
  }, [ws, raw]); // eslint-disable-line react-hooks/exhaustive-deps
  return !raw ? "" : hit.raw === raw ? hit.id ?? "" : "";
}
