FROM public.ecr.aws/docker/library/node:24.21.0-bookworm-slim AS workspace
WORKDIR /app
COPY package*.json ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json

FROM workspace AS server
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
ENV NODE_ENV=production
COPY apps/server apps/server
COPY packages/contracts packages/contracts
COPY packages/runtime/src packages/runtime/src
COPY infra/migrations infra/migrations
USER node
EXPOSE 3000 3001
CMD ["node", "apps/server/src/api.ts"]

FROM workspace AS web-build
RUN npm ci --no-audit --no-fund
COPY apps/web apps/web
COPY packages/contracts packages/contracts
COPY packages/runtime/src packages/runtime/src
RUN npm run build

FROM public.ecr.aws/docker/library/nginx:1.30.2-alpine AS web
COPY infra/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=web-build /app/apps/web/dist/ /usr/share/nginx/html/
EXPOSE 8080
