# Agent Evals with Hermes Agent at the commit used for the recorded results.
# docs/operations.md explains the settings.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund \
  && chmod -R a+rX package.json node_modules dist evidence sample

FROM node:22-bookworm-slim
ARG HERMES_REV=6e07eb48387044dbcaf12490931c2b8ca7ec8653
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git python3 python3-venv tini \
  && rm -rf /var/lib/apt/lists/*
RUN git init -q /opt/hermes-src \
  && git -C /opt/hermes-src fetch -q --depth=1 --no-tags https://github.com/NousResearch/hermes-agent.git "$HERMES_REV" \
  && git -C /opt/hermes-src checkout -q --detach "$HERMES_REV" \
  && python3 -m venv /opt/hermes \
  && /opt/hermes/bin/pip install --no-cache-dir -q -e /opt/hermes-src
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/evidence ./evidence
COPY --from=build /app/sample ./sample
RUN install -d -o node -g node -m 700 /data
ENV NODE_ENV=production EVAL_DATA=/data EVAL_BIND=0.0.0.0 \
  HERMES_BIN=/opt/hermes/bin/hermes EVAL_ENGINE="Hermes Agent 0.21.1 · 6e07eb48"
USER node
VOLUME /data
EXPOSE 4321
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.EVAL_PORT||4321)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["tini", "--"]
CMD ["node", "dist/scripts/serve.mjs"]
