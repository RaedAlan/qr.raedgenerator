FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/database/package.json packages/database/
COPY packages/shared/package.json packages/shared/
RUN npm ci --no-audit --no-fund
COPY apps apps
COPY packages packages
RUN npm run build

FROM build AS migrate
USER node
CMD ["npm","run","db:migrate"]

FROM build AS dependencies
RUN npm prune --omit=dev --workspace=@smart-qr/api --include-workspace-root --no-audit --no-fund

FROM node:24-alpine AS api
WORKDIR /app
COPY --from=dependencies /app/node_modules node_modules
COPY --from=build /app/node_modules/.prisma node_modules/.prisma
COPY --from=build /app/packages packages
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/package.json apps/api/
USER node
CMD ["node","apps/api/dist/server.js"]

FROM build AS pages
COPY infra/docker/pages.mjs .
ARG APP_HOST
ARG INDEXABLE=false
RUN TSX_TSCONFIG_PATH=apps/web/tsconfig.json node --import tsx pages.mjs

FROM nginx:stable-alpine AS web
COPY infra/nginx/nginx.conf /etc/nginx/nginx.conf
COPY infra/nginx/site.conf.template /etc/nginx/templates/site.conf.template
COPY --from=pages /app/apps/web/dist /site
USER nginx
ENV NGINX_ENVSUBST_OUTPUT_DIR=/tmp NGINX_ENVSUBST_FILTER="^(APP_HOST|REDIRECT_HOST|INDEXABLE)$"
CMD ["nginx","-g","daemon off;"]
