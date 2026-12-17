FROM node:24.24.0-bookworm-slim AS base
WORKDIR /app
ENV TZ=America/Sao_Paulo

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

# Usado pelos gates: código-fonte e dependências de desenvolvimento.
FROM deps AS dev
COPY . .

FROM dev AS build
RUN npm run build && cp -r src/db/migrations dist/db/migrations

FROM base AS runtime
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY views ./views
USER node
CMD ["node", "dist/server.js"]
