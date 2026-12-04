# apps/server/src/services/feed-data-tool-worker/Dockerfile
# feed-data-tool-worker — Cloud Run Service (pnpm + turbo monorepo).
# Build context = repo root:
#   cp apps/server/src/services/feed-data-tool-worker/Dockerfile Dockerfile
#   gcloud builds submit --tag ${REGION}-docker.pkg.dev/${PROJECT}/argos-jobs/feed-data-tool-worker:latest
#   rm Dockerfile

# ── Build stage ───────────────────────────────────────────────────────────────
# node:22 to match apps/server "engines": { "node": ">=22.0.0" }
FROM node:22-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

COPY . .

# The build context may carry stale incremental-build state from the local
# checkout (*.tsbuildinfo survives .dockerignore even when dist/ doesn't).
# A stale tsbuildinfo makes `tsc --build` skip emit entirely, which breaks
# every downstream project reference — clean it all before building.
RUN find . -name "*.tsbuildinfo" -type f -not -path "*/node_modules/*" -delete \
 && rm -rf packages/types/dist apps/server/dist apps/client/dist

RUN pnpm install --frozen-lockfile

# Types first (forced, so it always emits), then the server.
RUN pnpm --filter ./packages/types exec tsc --build --force \
 && pnpm --filter ./apps/server run build

# Drop dev dependencies for the runtime copy (best-effort).
RUN pnpm prune --prod || true

# ── Runtime stage ─────────────────────────────────────────────────────────────
# pnpm's node_modules is a symlink tree into node_modules/.pnpm, so the whole
# workspace is copied as-is to keep links intact.
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /repo

COPY --from=build /repo .

EXPOSE 8080
# bootstrap loads Secret Manager env (same pattern as the main server) and
# then requires ./index — never point CMD at index.js directly.
CMD ["node", "apps/server/dist/services/feed-data-tool-worker/bootstrap.js"]