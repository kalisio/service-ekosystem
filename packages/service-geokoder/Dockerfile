ARG NODE_VERSION=24
ARG DEBIAN_VERSION=bookworm

# As in apps (eg. kano), the build context is the workspace directory, ie. the parent of
# service-ekosystem. When the CI script (scripts/build_package.sh) has copied a kli file
# as 'kli.js' in the workspace, it is used to install & link cross-ekosystem dependencies
# (feathers-distributed, kdk-*-api ...) to the cloned sources. Otherwise dependencies are
# installed from their published catalog version.

## Use a builder
##

FROM node:${NODE_VERSION}-${DEBIAN_VERSION}-slim AS builder
LABEL maintainer="Kalisio <contact@kalisio.xyz>"

# git is required to pull some node packages from github,
# python3/make/g++ to compile native modules
RUN DEBIAN_FRONTEND=noninteractive && \
  apt-get update && \
  apt-get --no-install-recommends --yes install \
    ca-certificates git python3 make g++ && \
  rm -rf /var/lib/apt/lists/*

COPY . /opt/kalisio

# No .git folder in the context, no need for git hooks
ENV SKIP_HUSKY=1
# kli installs the whole workspace, do not download browsers for packages using puppeteer (as in apps)
ENV PUPPETEER_SKIP_DOWNLOAD=true

# Use the pnpm version required by the monorepo (packageManager field)
RUN npm install -g pnpm@$(node -p "require('/opt/kalisio/service-ekosystem/package.json').packageManager.split('@')[1]")

# With kli: install & link the workspace. Without kli: install the service only, from the catalog.
WORKDIR /opt/kalisio
RUN \
  if [ -f /opt/kalisio/kli.js ]; then \
    (cd /opt/kalisio/meta-ekosystem && pnpm install) && \
    node /opt/kalisio/meta-ekosystem/packages/meta-cli/bin/kli.js /opt/kalisio/kli.js --install --fail-on-error --production && \
    rm -fR /opt/kalisio/meta-ekosystem /opt/kalisio/kli.js; \
  else \
    cd /opt/kalisio/service-ekosystem && \
    NODE_ENV=production pnpm install --frozen-lockfile --filter @kalisio/core-service --filter @kalisio/service-geokoder --ignore-scripts --prod && \
    pnpm --filter @kalisio/service-geokoder rebuild sqlite3 @mapbox/vtquery; \
  fi


## Copy to final container
##

FROM node:${NODE_VERSION}-${DEBIAN_VERSION}-slim
LABEL maintainer="Kalisio <contact@kalisio.xyz>"

# DuckDB provider needs ca certificates to access S3 datasets
RUN DEBIAN_FRONTEND=noninteractive && \
  apt-get update && \
  apt-get --no-install-recommends --yes install \
    ca-certificates && \
  apt-get clean && \
  rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production

COPY --from=builder --chown=node:node /opt/kalisio /opt/kalisio
RUN npm install -g pnpm@$(node -p "require('/opt/kalisio/service-ekosystem/package.json').packageManager.split('@')[1]")
RUN ln -s /opt/kalisio/service-ekosystem/packages/service-geokoder /geokoder

USER node
WORKDIR /geokoder
EXPOSE 8080

CMD [ "pnpm", "prod" ]
