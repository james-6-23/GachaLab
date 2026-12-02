# syntax=docker/dockerfile:1

FROM node:24-alpine AS builder
WORKDIR /app

RUN npm install -g pnpm@12.16.1

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY index.html admin.html tsconfig.json tsconfig.server.json vite.config.ts ./
COPY public ./public
COPY src ./src
COPY server ./server

RUN pnpm run build

FROM node:24-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    STATIC_DIR=/app/dist \
    DB_DRIVER=auto \
    SQLITE_PATH=/app/data/gachalab.db \
    CONFIG_PATH=/app/config/config.json

RUN npm install -g pnpm@12.16.1

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile \
    && pnpm store prune \
    && mkdir -p /app/config /app/data \
    && chown -R node:node /app

COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/dist-server ./dist-server
COPY --chown=node:node config.example.json /app/config.example.json

USER node
EXPOSE 3000
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz >/dev/null 2>&1 || exit 1

CMD ["node", "dist-server/server/index.js"]
