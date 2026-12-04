# apps/server/src/services/checks-worker/Dockerfile
# checks-worker — Cloud Run Service (pnpm + turbo monorepo). Same build as feed-data-tool-worker,
# different entrypoint. Build context = repo root:
#   cp apps/server/src/services/checks-worker/Dockerfile Dockerfile
#   gcloud builds submit --tag us-west1-docker.pkg.dev/argos-31415/argos-jobs/checks-worker:latest \
#     --project=argos-31415 --machine-type=e2-highcpu-8 .
#   rm Dockerfile
# The server's tsc build needs more than Node's default ~2 GB heap, and the default
# Cloud Build machine (~4 GB RAM) can't back a larger one — hence both the ENV below
# and --machine-type.

FROM node:22-slim AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

COPY . .

# Stale incremental-build state makes `tsc --build` skip emit; clear it first.
RUN find . -name "*.tsbuildinfo" -type f -not -path "*/node_modules/*" -delete \
 && rm -rf packages/types/dist apps/server/dist apps/client/dist

ENV NODE_OPTIONS=--max-old-space-size=6144
RUN pnpm install --frozen-lockfile

RUN pnpm --filter ./packages/types exec tsc --build --force \
 && pnpm --filter ./apps/server run build

RUN pnpm prune --prod || true

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=build /repo .

EXPOSE 8080
# bootstrap loads Secret Manager env, then requires ./index — never point CMD at index.js.
CMD ["node", "apps/server/dist/services/checks-worker/bootstrap.js"]
