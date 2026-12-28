# SPDX-License-Identifier: FSL-1.1-MIT
# Kumiban v1 image: build the web app, then a slim Node 26 runtime that runs the server as a non-root user.
# Build: docker build -t kumiban .   Run: see docker-compose.selfhost.yml and docs/self-hosting.md.
# Migrations run when the server starts.

FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build:web && npm prune --omit=dev --no-audit --no-fund

FROM node:26-bookworm-slim
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist/web ./dist/web
COPY src/server ./src/server
COPY src/shared ./src/shared
COPY drizzle ./drizzle
COPY design ./design
# the agent playbook, served as the MCP resource kumiban://playbook (src/server/agents/playbook.ts)
COPY docs/agent-playbook.md ./docs/agent-playbook.md
# the bundled plugin's version: hello names a newer one to sessions running an older plugin (src/server/agents/core.ts)
COPY bridge/.claude-plugin/plugin.json ./bridge/.claude-plugin/plugin.json
COPY LICENSE.md THIRD_PARTY_NOTICES.md ./
# DATA_DIR holds attachments when STORAGE=local; mount a volume there (docker run -v kumiban-data:/data).
# No VOLUME instruction: hosts such as Railway refuse it and attach their own volumes.
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/server/main.ts"]
