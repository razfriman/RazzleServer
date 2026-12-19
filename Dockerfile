# Build the browser client and server, then run them from a slim image.
FROM node:24-bookworm-slim AS build
WORKDIR /srv/razzle
COPY package.json pnpm-lock.yaml ./
RUN corepack pnpm install --frozen-lockfile --ignore-scripts
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN corepack pnpm build

FROM node:24-bookworm-slim
WORKDIR /srv/razzle
COPY package.json pnpm-lock.yaml ./
RUN corepack pnpm install --prod --frozen-lockfile --ignore-scripts \
    && mkdir -p Data/DB Data/WZ \
    && chown node:node Data/DB
COPY --from=build /srv/razzle/dist ./dist
COPY web ./web
COPY docs/brand ./docs/brand
COPY Data/appsettings.json ./Data/
COPY Data/DataCache ./Data/DataCache
USER node
ENV NODE_ENV=production RAZZLE_BIND=0.0.0.0
EXPOSE 3000
CMD ["node", "dist/main.js"]
