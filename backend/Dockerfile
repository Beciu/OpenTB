# syntax=docker/dockerfile:1.7

ARG NODE_VERSION=24-alpine

# ---------- Stage 1: install all deps + build TS ----------
FROM node:${NODE_VERSION} AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
ENV NODE_ENV=development
RUN npm install --include=dev

COPY tsconfig.json ./
COPY src ./src

RUN npm run build

# ---------- Stage 2: production deps only ----------
FROM node:${NODE_VERSION} AS deps

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev && npm cache clean --force

# ---------- Stage 3: runtime ----------
FROM node:${NODE_VERSION} AS runtime

ENV NODE_ENV=production \
    PORT=3000 \
    STATIC_DATA_DIR=/app/static-data

WORKDIR /app

RUN apk add --no-cache tini tzdata

COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY package.json ./
COPY data /app/static-data

# SQL migration files used by the auto-runner at startup. Path resolved at
# runtime relative to dist/db/migrate.js (i.e. /app/drizzle).
COPY drizzle /app/drizzle

# OpenAPI spec served at /api/docs/openapi.yaml — read once at startup.
COPY openapi.yaml /app/openapi.yaml

# Owner-only files outside the database (bind-mounted from ./local-data).
RUN mkdir -p /app/local-data && chown -R node:node /app

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# tini is the only entrypoint we need now — there's no longer any state to
# initialise on disk, so the previous shim script has been removed.
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/index.js"]
