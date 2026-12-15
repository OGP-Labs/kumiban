// SPDX-License-Identifier: FSL-1.1-MIT
// File type tiles (SPEC §11g item 9): the type icon and the extension, tinted by type. Pictures get a thumbnail
// elsewhere; every other file gets this tile. Ported from prototype/components/files.js (FT, FT_IC, ftTile) and
// design/shared.css (.ftile, .ft-*, .ftmini).
import type { ReactNode } from "react";

import { fileExt, fileType } from "../lib/file-type.ts";
import type { FileType } from "../lib/file-type.ts";

// prototype FT_IC, as JSX (viewBox 24, stroke 2)
const page = <path d="M6 3h8l4 4v14H6z" />;
const FT_IC: Record<FileType, ReactNode> = {
  image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-9 9" /></>,
  video: <><rect x="3" y="5" width="14" height="14" rx="2" /><path d="M17 10l4-2v8l-4-2" /></>,
  audio: <><path d="M9 18V6l10-2v12" /><circle cx="7" cy="18" r="2" /><circle cx="17" cy="16" r="2" /></>,
  pdf: <>{page}<path d="M14 3v4h4" /></>,
  archive: <>{page}<path d="M11 3v2M11 7v2M11 11v2" /><rect x="10" y="14" width="3" height="3" rx=".5" /></>,
  doc: <>{page}<path d="M9 12h6M9 15h6M9 18h4" /></>,
  sheet: <>{page}<path d="M9 11h6v7H9zM12 11v7M9 14.5h6" /></>,
  slides: <>{page}<rect x="9" y="11" width="6" height="5" rx=".5" /></>,
  design: <><path d="M12 3l8 8-8 8-8-8z" /><circle cx="12" cy="11" r="2" /></>,
  code: <path d="M9 8l-4 4 4 4M15 8l4 4-4 4" />,
  text: <>{page}<path d="M9 12h6M9 15h6" /></>,
  other: <>{page}<path d="M14 3v4h4" /></>,
};
export const FtIcon = ({ t, size }: { t: FileType; size: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{FT_IC[t]}</svg>
);

// prototype ftTile: 40×44 (big 84×96), icon 18 (big 28), up to four letters of the extension
export function FtTile({ name, mime, big }: { name: string; mime?: string; big?: boolean }) {
  const t = fileType(name, mime), e = fileExt(name).slice(0, 4).toUpperCase();
  return <span className={`ftile ft-${t}${big ? " big" : ""}`} aria-hidden="true"><FtIcon t={t} size={big ? 28 : 18} />{e && <b>{e}</b>}</span>;
}
// prototype .ftmini (staged upload chips): 22×22, icon 13
export const FtMini = ({ name, mime, className }: { name: string; mime?: string; className?: string }) => {
  const t = fileType(name, mime);
  return <span className={`ftmini ft-${t}${className ? ` ${className}` : ""}`} aria-hidden="true"><FtIcon t={t} size={13} /></span>;
};
