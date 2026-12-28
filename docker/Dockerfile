# The browser of the screenshots, for src/vrt/browser.ts: Playwright's own image without Firefox,
# WebKit and the Chromium with a window, which is a third of the download. Playwright installs the
# same Chromium and the same fonts, so it draws the same pixels. After
# https://github.com/microsoft/playwright/blob/main/utils/docker/Dockerfile.noble
#
# .github/workflows/image.yml publishes it when this file changes. Then put the digest that it
# prints in src/vrt/browser.ts and .github/workflows/ci.yml.
ARG PLAYWRIGHT_VERSION=1.66.0

FROM node:26-slim AS node
ARG PLAYWRIGHT_VERSION
RUN npm install --prefix /playwright playwright-core@$PLAYWRIGHT_VERSION

FROM ubuntu:noble
LABEL org.opencontainers.image.source=https://github.com/kasperpeulen/vitest-plugin-tanstack-cloudflare
ENV LANG=C.UTF-8 LC_ALL=C.UTF-8 PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN useradd --create-home pwuser
COPY --from=node /usr/local/bin/node /usr/local/bin/
# Node.js needs libatomic1. The browser is a layer of its own, so that both download at once.
RUN --mount=from=node,source=/playwright,target=/playwright \
    apt-get update && \
    apt-get install --yes --no-install-recommends ca-certificates libatomic1 && \
    node /playwright/node_modules/playwright-core/cli.js install-deps chromium && \
    rm -rf /var/lib/apt/lists/*
RUN --mount=from=node,source=/playwright,target=/playwright \
    node /playwright/node_modules/playwright-core/cli.js install --only-shell chromium
