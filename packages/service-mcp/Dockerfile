ARG NODE_VERSION=24
ARG DEBIAN_VERSION=bookworm

FROM node:${NODE_VERSION}-${DEBIAN_VERSION}-slim AS builder

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.34.5 --activate

# Outils de compilation pour les modules natifs
RUN apt-get update && apt-get install -y --no-install-recommends \
  python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/service-mcp/package.json ./packages/service-mcp/

ENV NODE_ENV=production

RUN pnpm install \
  --frozen-lockfile \
  --filter @kalisio/service-mcp \
  --ignore-scripts \
  --prod

COPY packages/service-mcp/src ./packages/service-mcp/src
COPY packages/service-mcp/config ./packages/service-mcp/config

FROM node:${NODE_VERSION}-${DEBIAN_VERSION}-slim
LABEL maintainer="Kalisio <contact@kalisio.xyz>"

COPY --from=builder --chown=node:node /app /app
RUN ln -s /app/packages/service-mcp /mcp

USER node
WORKDIR /mcp
EXPOSE 8080

CMD ["node", "src/main.js"]
