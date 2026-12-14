# A Linux box for running Forge's evals on any host, e.g. Windows with
# Application Control, which blocks the unsigned native npm modules that the
# generated projects install. See evals/README.md, "Run the evals in Docker".
#
# Node 22 matches CI. The generated projects choose their own stacks, so the
# box also carries the other toolchains the samples pick: Go, Python, pnpm.
FROM node:22-bookworm

ARG TARGETARCH
ARG GO_VERSION=1.27.5
ARG PLAYWRIGHT_VERSION=1.66.0

# The docker CLI and its compose plugin talk to the dind sidecar, never to the host.
COPY --from=docker:cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker:cli /usr/local/libexec/docker/cli-plugins /usr/local/libexec/docker/cli-plugins

RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates python3 python3-venv python3-pip \
 && curl -fsSL "https://go.dev/dl/go${GO_VERSION}.linux-${TARGETARCH:-amd64}.tar.gz" | tar -C /usr/local -xz \
 && npx -y "playwright@${PLAYWRIGHT_VERSION}" install-deps \
 && pip3 install --break-system-packages --no-cache-dir uv \
 && rm -rf /var/lib/apt/lists/* \
 && corepack enable \
 && npm install -g @anthropic-ai/claude-code \
 && git config --system user.name "Forge Eval" \
 && git config --system user.email "eval@forge.invalid" \
 && git config --system init.defaultBranch main \
 && git config --system safe.directory '*'

# A stand-in browser for the generated projects' e2e runs. The eval permissions
# can refuse a phase's own browser download (e.g. a VAR=x prefixed command), so
# the runner launches this one instead (standInChromium in evals/src/run.ts).
RUN PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers npx -y "playwright@${PLAYWRIGHT_VERSION}" install chromium \
 && ln -s "$(find /opt/pw-browsers -type f -name chrome -path '*chrome-linux*' | head -n 1)" /opt/pw-browsers/chromium \
 && /opt/pw-browsers/chromium --version

ENV PATH=/usr/local/go/bin:/root/go/bin:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0

WORKDIR /forge
