ARG NODE_VERSION=24
ARG DEBIAN_VERSION=bookworm

# As in apps (eg. kano), the build context is the workspace directory, ie. the parent of
# service-ekosystem. When the CI script (scripts/build_package.sh) has copied a kli file
# as 'kli.js' in the workspace, it is used to install & link cross-ekosystem dependencies
# (feathers-distributed, kdk-*-api ...) to the cloned sources. Otherwise dependencies are
# installed from their published catalog version.

# Puppeteer notes (see kalisio/kapture):
#   - https://github.com/puppeteer/puppeteer/blob/main/docs/troubleshooting.md#running-puppeteer-in-docker
#   - WebGL support: https://github.com/flolu/docker-puppeteer-webgl/blob/master/Dockerfile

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
    NODE_ENV=production pnpm install --frozen-lockfile --filter @kalisio/service-kapture --ignore-scripts --prod; \
  fi


## Copy to final container
##

FROM node:${NODE_VERSION}-${DEBIAN_VERSION}-slim
LABEL maintainer="Kalisio <contact@kalisio.xyz>"

# Install Google Chrome — provides the browser and all its system libraries —
# plus fonts and a headless X server for Puppeteer
RUN export DEBIAN_FRONTEND=noninteractive \
  && apt-get update \
  && apt-get install -y wget gnupg \
  && wget -q -O - https://dl-ssl.google.com/linux/linux_signing_key.pub | apt-key add - \
  && sh -c 'echo "deb [arch=amd64] http://dl.google.com/linux/chrome/deb/ stable main" >> /etc/apt/sources.list.d/google.list' \
  && apt-get update \
  && apt-get install -y \
    google-chrome-stable \
    fonts-ipafont-gothic \
    fonts-wqy-zenhei \
    fonts-thai-tlwg \
    fonts-kacst \
    fonts-freefont-ttf \
    libxss1 \
    xorg \
    xserver-xorg \
    xvfb \
    libx11-dev \
    libxext-dev \
    --no-install-recommends \
  && rm -rf /var/lib/apt/lists/*

# Use the system Chrome installed above instead of a Puppeteer-managed browser
ENV PUPPETEER_SKIP_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome-stable

ENV NODE_ENV=production

COPY --from=builder --chown=node:node /opt/kalisio /opt/kalisio
RUN npm install -g pnpm@$(node -p "require('/opt/kalisio/service-ekosystem/package.json').packageManager.split('@')[1]")
RUN ln -s /opt/kalisio/service-ekosystem/packages/service-kapture /kapture

USER node
WORKDIR /kapture
EXPOSE 3000

CMD [ "pnpm", "prod" ]
