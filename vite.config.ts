// SPDX-License-Identifier: FSL-1.1-MIT
// The web app (src/web) → dist/web, served by the Hono server in production.
// Dev: `npm run dev:web` (Vite) proxies /api and the landing page to the server (`npm run dev`).
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const server = process.env.KUMIBAN_SERVER || `http://localhost:${process.env.PORT || 3000}`;
const landingFiles = "^/(favicon\\.ico|favicon\\.svg|apple-touch-icon\\.png|og-image\\.png|product-board\\.webp|robots\\.txt|sitemap\\.xml|site\\.webmanifest|offline|sw\\.js|icons/.*|splash/.*)?$";

export default defineConfig({
  root: `${root}src/web`,
  plugins: [react()],
  build: {
    outDir: `${root}dist/web`, emptyOutDir: true, manifest: true,
    rolldownOptions: { input: { main: `${root}src/web/index.html`, fonts: `${root}src/web/ui/styles/fonts.css` } }, // fonts.css: also linked by the landing page (manifest key ui/styles/fonts.css)
  },
  server: {
    port: Number(process.env.WEB_PORT || 5173), strictPort: true,
    fs: { allow: [root] },
    proxy: { "^/api/": { target: server, changeOrigin: false }, [landingFiles]: { target: server, changeOrigin: false } },
  },
});
