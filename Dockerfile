# Production-like image: the API serving the built web app (docs/11 §2). Used by
# `docker compose --profile app up --build` and as the base for staging later.
# Migrations are NOT run by this image; they run separately as ob_migrator (least privilege).

ARG NODE_IMAGE=node:24.19.0-bookworm-slim

FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV CI=true
COPY package.json package-lock.json .npmrc ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-fund --no-audit
COPY tsconfig.base.json ./
COPY packages/contracts packages/contracts
COPY prisma prisma
COPY apps/api apps/api
COPY apps/web apps/web
RUN npm run build:contracts \
  && npm run prisma:generate \
  && npm run build -w @orderbridge/api \
  && npm run build -w @orderbridge/web

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json .npmrc ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --no-fund --no-audit -w @orderbridge/api -w @orderbridge/contracts --include-workspace-root=false \
  && npm cache clean --force
COPY --from=build /app/packages/contracts/dist packages/contracts/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/web/dist apps/web/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "apps/api/dist/server.js"]
