# ═══ Afagh React SPA image (cutover) ═══
# Multi-stage: Vite build → unprivileged nginx serving the static dist.
# The Go edge (backend-go) proxies owned SPA prefixes to this service via
# AFAGH_SPA_UPSTREAM; it is not meant to be exposed directly in production
# (compose binds it to 127.0.0.1 only, for smoke checks).
FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.27-alpine
# SPA base is /app/ (vite.config.ts) but PWA files (manifest, sw.js,
# offline.html, icons, fonts) are addressed from the site root in Go-only
# mode. Serving the same dist at both / and /app/ makes both shapes work
# without rewriting asset URLs; the dist is small and content-hashed.
COPY --from=build /src/dist /usr/share/nginx/html
COPY --from=build /src/dist /usr/share/nginx/html/app
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 8080
