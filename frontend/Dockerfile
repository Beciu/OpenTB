# syntax=docker/dockerfile:1.7

ARG NODE_VERSION=24-alpine
ARG NGINX_VERSION=1.27-alpine

# ---------- Stage 1: build the static bundle ----------
FROM node:${NODE_VERSION} AS builder

WORKDIR /app

# Install deps first for layer caching.
COPY package.json package-lock.json ./
# Need devDependencies (vite, typescript, tailwind) to build.
ENV NODE_ENV=development
RUN npm ci

COPY tsconfig.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src

# NODE_ENV=development above is only for npm ci: left on, Vite bundles
# React's development build (slower, every effect run twice).
RUN NODE_ENV=production npm run build

# ---------- Stage 2: nginx serving the static build ----------
FROM nginx:${NGINX_VERSION} AS runtime

# Default: backend reachable on the docker compose network as `backend:3000`.
ENV API_UPSTREAM=http://backend:3000

# The official nginx-alpine image already supports template substitution via
# /etc/nginx/templates/*.template — but by default it substitutes *all* env
# vars, which would clobber nginx's own $host / $remote_addr placeholders.
# Restrict to just the one we actually template.
ENV NGINX_ENVSUBST_TEMPLATE_DIR=/etc/nginx/templates
ENV NGINX_ENVSUBST_OUTPUT_DIR=/etc/nginx/conf.d
ENV NGINX_ENVSUBST_FILTER="^(API_UPSTREAM)$"

# Drop the stock site config; the template will produce /etc/nginx/conf.d/default.conf.
RUN rm /etc/nginx/conf.d/default.conf

COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=builder /app/dist /usr/share/nginx/html

# Run nginx unprivileged. The alpine base ships with a `nginx` user; we need
# to make every path nginx writes to (cache, pid, html, generated conf,
# templates) owned by it. We also relocate the pid file to /tmp so we don't
# need to mess with /run permissions.
RUN sed -i 's,listen\s*80;,listen 8080;,g' /etc/nginx/nginx.conf 2>/dev/null || true \
    && sed -i 's,^pid\s\+.*;,pid /tmp/nginx.pid;,' /etc/nginx/nginx.conf \
    && chown -R nginx:nginx /var/cache/nginx /usr/share/nginx/html /etc/nginx/conf.d /etc/nginx/templates

USER nginx
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null 2>&1 || exit 1
