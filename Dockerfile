# Multi-stage production Dockerfile for GharKhata Express API (Cloud Run: gharkhata-api)
# Builds server.ts into dist-server/server.mjs with zero dev dependencies or Firebase dev configs.

FROM node:22-alpine AS builder
WORKDIR /app

# Install dependencies needed to bundle server.ts with esbuild
COPY package.json ./
RUN npm install --no-audit --no-fund

# Copy only backend TypeScript source files
COPY server.ts ./
COPY server ./server

# Bundle Express API server into a standalone ESM entry point (keeping npm packages external)
RUN npx esbuild server.ts \
  --bundle \
  --platform=node \
  --format=esm \
  --packages=external \
  --outfile=dist-server/server.mjs

# -----------------------------------------------------------------------------
# Production runtime stage (minimal, non-root, API-only, no dev Firebase config)
# -----------------------------------------------------------------------------
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

RUN addgroup -S appgroup && adduser -S appuser -G appgroup

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force

# Copy only the compiled backend bundle.
# Intentionally excludes firebase-applet-config.json, .env*, src/, dist/, and secrets
# so Cloud Run strictly requires explicit runtime FIREBASE_PROJECT_ID and Secret Manager values.
COPY --from=builder --chown=appuser:appgroup /app/dist-server ./dist-server

USER appuser
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "const p=process.env.PORT||8080;fetch('http://127.0.0.1:'+p+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist-server/server.mjs"]
