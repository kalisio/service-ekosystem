ARG NODE_VERSION=20
ARG DEBIAN_VERSION=bookworm

# We must build core-service first
FROM node:${NODE_VERSION}-${DEBIAN_VERSION}-slim AS core-builder

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.34.5 --activate

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json vite.base-config.js ./
COPY packages/core-service ./packages/core-service

RUN pnpm install \
  --frozen-lockfile \
  --filter @kalisio/core-service \
  --ignore-scripts && \
  pnpm build:core-service

FROM node:${NODE_VERSION}-${DEBIAN_VERSION}-slim AS builder

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.34.5 --activate

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY packages/core-service ./packages/core-service
COPY packages/service-kross ./packages/service-kross

ENV NODE_ENV=production

RUN pnpm install \
  --frozen-lockfile \
  --filter @kalisio/core-service \
  --filter @kalisio/service-kross \
  --ignore-scripts \
  --prod

FROM node:${NODE_VERSION}-${DEBIAN_VERSION}-slim
LABEL maintainer="KALISIO <>"

RUN DEBIAN_FRONTEND=noninteractive && \
  apt-get update && \
  apt-get --no-install-recommends --yes install \
    ca-certificates && \
  apt-get clean && \
  rm -rf /var/lib/apt/lists/*

COPY --from=builder --chown=node:node /app /app
COPY --from=core-builder --chown=node:node /app/packages/core-service/dist /app/packages/core-service/dist
RUN ln -s /app/packages/service-kross /kross

USER node
WORKDIR /kross
EXPOSE 8080

CMD ["node", "src/main.js"]
