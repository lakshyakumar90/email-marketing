FROM node:22-bookworm-slim
WORKDIR /srv
COPY package*.json turbo.json tsconfig.base.json ./
COPY apps/ apps/
COPY packages/ packages/
RUN npm ci --no-audit --no-fund && npm run build -- --concurrency=1 --filter=!@mailforge/web
USER node
ARG RELEASE_SHA
ENV RELEASE_SHA=$RELEASE_SHA
COPY deploy/chimpmail/bootstrap.cjs deploy/chimpmail/bootstrap.cjs

