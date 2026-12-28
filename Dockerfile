# One service: the API also delivers the web app. Used by render.yaml.
FROM node:24-bookworm-slim AS build
ENV MONGOMS_DISABLE_POSTINSTALL=1
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages packages
RUN npm ci
COPY apps apps
RUN npm run build

FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages packages
RUN npm ci --omit=dev -w @utilitytech/api

FROM node:24-bookworm-slim
ENV NODE_ENV=production WEB_DIR=/app/web
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY --from=deps /app/packages packages
COPY --from=build /app/apps/api/package.json apps/api/package.json
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/web/dist web
USER node
WORKDIR /app/apps/api
CMD ["node", "dist/server.js"]
