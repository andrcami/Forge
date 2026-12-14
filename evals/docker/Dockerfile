# A Linux box for running Forge's evals on any host, e.g. Windows with
# Application Control, which blocks the unsigned native npm modules that the
# generated projects install. See evals/README.md, "Run the evals in Docker".
FROM mcr.microsoft.com/playwright:v1.66.0-noble

# The docker CLI and its compose plugin talk to the dind sidecar, never to the host.
COPY --from=docker:cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker:cli /usr/local/libexec/docker/cli-plugins /usr/local/libexec/docker/cli-plugins

RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g @anthropic-ai/claude-code \
 && git config --system user.name "Forge Eval" \
 && git config --system user.email "eval@forge.invalid" \
 && git config --system init.defaultBranch main \
 && git config --system safe.directory '*'

WORKDIR /forge
