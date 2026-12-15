// SPDX-License-Identifier: FSL-1.1-MIT
// A file's type for its tile (SPEC §11g item 9): by extension (prototype components/files.js FT), then by MIME type.
export type FileType = "image" | "video" | "audio" | "pdf" | "archive" | "doc" | "sheet" | "slides" | "design" | "code" | "text" | "other";

// by extension first (prototype FT), then by MIME type
const BY_EXT: [FileType, RegExp][] = [
  ["image", /^(png|jpe?g|gif|webp|avif|heic|heif|bmp|tiff?|svg|ico)$/], ["video", /^(mp4|mov|webm|mkv|avi|m4v|wmv)$/],
  ["audio", /^(mp3|wav|m4a|aac|ogg|flac|opus)$/], ["pdf", /^pdf$/], ["archive", /^(zip|rar|7z|tar|gz|tgz|bz2|xz)$/],
  ["doc", /^(docx?|odt|rtf|pages)$/], ["sheet", /^(xlsx?|ods|csv|tsv|numbers)$/], ["slides", /^(pptx?|odp|key)$/],
  ["design", /^(fig|sketch|psd|ai|xd|indd|afdesign)$/],
  ["code", /^(js|mjs|ts|tsx|jsx|py|rb|go|rs|java|kt|swift|c|cc|cpp|h|cs|php|sh|sql|html?|css|scss|json|ya?ml|toml|xml|diff|patch|ipynb)$/],
  ["text", /^(txt|md|log|rtf)$/],
];
const BY_MIME: [FileType, RegExp][] = [
  ["image", /^image\//], ["video", /^video\//], ["audio", /^audio\//], ["pdf", /pdf$/], ["archive", /zip|rar|7z|tar|gzip/],
  ["sheet", /sheet|excel|csv/], ["slides", /presentation|powerpoint/], ["doc", /word|document|rtf/],
  ["code", /json|javascript|typescript|x-python|xml|html|css|x-diff|x-patch/], ["text", /^text\//],
];

export const fileExt = (name: string) => (/\.([a-z0-9]{1,8})$/i.exec(name)?.[1] ?? "").toLowerCase();
export function fileType(name: string, mime = ""): FileType {
  const e = fileExt(name);
  for (const [t, r] of BY_EXT) if (r.test(e)) return t;
  for (const [t, r] of BY_MIME) if (r.test(mime.toLowerCase())) return t;
  return "other";
}

