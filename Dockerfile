# Stage 1: Build React + Vite web frontend
FROM node:22-alpine AS web-builder
WORKDIR /app
COPY shared ./shared
COPY web/package.json web/package-lock.json ./web/
RUN cd web && npm ci
COPY web ./web
RUN cd web && npm run build

# Stage 2: Build TypeScript backend server
FROM node:22-alpine AS server-builder
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci
COPY server ./server
COPY shared ./shared
COPY tests ./tests
COPY web/src/lib/vault-crypto.ts ./web/src/lib/vault-crypto.ts
RUN npm run build

# Stage 3: Minimal production runtime with ffmpeg and non-root user
FROM node:22-alpine AS runtime
RUN apk add --no-cache ffmpeg

WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4185 \
    IQLEX_MEDIA_DIR=/music \
    IQLEX_DATA_DIR=/data

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=server-builder /app/dist ./dist
COPY --from=web-builder /app/web/dist ./web/dist
COPY scripts ./scripts

RUN mkdir -p /music /data && chown -R node:node /app /music /data

USER node

VOLUME ["/music", "/data"]
EXPOSE 4185

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4185) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/server/index.js"]
