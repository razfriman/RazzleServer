FROM node:24-bookworm-slim
WORKDIR /srv/razzle
COPY package.json pnpm-lock.yaml ./
RUN corepack pnpm install --prod --frozen-lockfile --ignore-scripts \
    && mkdir -p Data/DB \
    && chown node:node Data/DB
COPY src ./src
COPY Data/appsettings.json ./Data/
COPY Data/DataCache ./Data/DataCache
USER node
ENV NODE_ENV=production RAZZLE_BIND=0.0.0.0
EXPOSE 8484 7575-7577 8787
CMD ["node", "src/main.ts"]
