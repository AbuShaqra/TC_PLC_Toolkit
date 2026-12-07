# TC Toolkit: a VS Code extension (plain CommonJS JavaScript, no build step) for Beckhoff TwinCAT 3 PLC
# projects. Built and tested the way CI does (.github/workflows/ci.yml): `npm ci`, then `npm test`
# (test/run.js, standalone Node, no VS Code needed). CI runs on Windows with Node 24; the suite also passes
# on Linux. g++ lets the optional end-to-end gates (bundled ST compiler -> C++ -> g++ -> run) run as well.
FROM node:24-bookworm
ENV DEBIAN_FRONTEND=noninteractive \
    CI=true
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git g++ \
    && rm -rf /var/lib/apt/lists/*

# scanner contract: the checkout lives inside the image, at /src
COPY . /src
WORKDIR /src

# Dependencies from the lockfile. The project needs no install scripts.
RUN npm config set loglevel error && npm ci --ignore-scripts

# Static gates, as in CI. A failure is reported but does not abort the image.
RUN npm run lint || echo "WARNING: lint reported problems"
RUN npm run typecheck || echo "WARNING: typecheck reported problems"

# The whole suite (about 160 harnesses, two minutes). Everything it needs is in the checkout (the synthetic
# sample/ project, the vendored compiler under resources/compiler/), so it runs offline. A failing test should
# not abort the image build; the scanner can run it again.
RUN npm test || echo "WARNING: npm test reported failures"
