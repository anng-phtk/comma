# Self-contained Comma v1.0 container (Web App + Express API + Live Review WS Server)
FROM node:22-alpine AS builder
WORKDIR /build

COPY app/package.json app/package-lock.json ./app/
COPY api/package.json api/package-lock.json ./api/
RUN npm --prefix /build/app ci && npm --prefix /build/api ci

COPY app/ ./app/
COPY api/ ./api/
RUN npm --prefix /build/app run build && npm --prefix /build/api run build

FROM node:22-alpine AS runner
WORKDIR /app/api
ENV NODE_ENV=production
ENV PORT=3001
ENV COMMA_STATIC_DIR=/app/public

COPY api/package.json api/package-lock.json ./
RUN npm ci --omit=dev

COPY --from=builder /build/api/dist ./dist
COPY --from=builder /build/app/dist /app/public
COPY data/tones /app/data/tones

EXPOSE 3001
CMD ["node", "dist/server.js"]
