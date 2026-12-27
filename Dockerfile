# Olvos: self-hosted personal finance. Build: docker build -t olvos .
# Run:   docker compose up -d   (see docker-compose.yml and docs/self-hosting.md)

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY index.html tsconfig.json vite.config.ts postcss.config.js ./
COPY public ./public
COPY shared ./shared
COPY src ./src
RUN npm run build

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
LABEL org.opencontainers.image.title="Olvos" \
      org.opencontainers.image.description="Self-hosted personal finance: everything you own and owe, and why it changed." \
      org.opencontainers.image.source="https://github.com/olvos-app/olvos" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=5173 \
    DATA_DIR=/data
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json LICENSE THIRD_PARTY_NOTICES.md ./
COPY server ./server
# Shared money/date logic used by the server.
COPY shared ./shared
# The interface catalogues: notifications the server sends are worded in each person's language.
COPY src/i18n ./src/i18n
# Security fixes published since the base image was built (apk upgrade), and su-exec: the entrypoint fixes ownership
# of mounted disks (often root-owned on hosting platforms), then runs Olvos as the unprivileged `node` user.
RUN apk upgrade --no-cache && apk add --no-cache su-exec && mkdir -p /data && chown node:node /data
# Package managers are only needed to build, and each brings its own dependencies to keep patched.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --chmod=755 deploy/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
VOLUME ["/data"]
EXPOSE 5173
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5173)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.mjs"]
