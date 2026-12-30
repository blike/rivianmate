# Compile portable JavaScript/assets once, without emulating the target CPU.
FROM --platform=$BUILDPLATFORM node:22-trixie-slim AS build
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json server/
COPY web/package.json web/
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY server ./server
COPY web ./web
RUN pnpm -r build

# Runtime dependencies are pure JavaScript, so they're installed on the build
# platform too: nothing runs under QEMU, where pnpm crashes on arm64. A native
# dependency would need this stage to run on the target platform again.
# Source edits must not invalidate installation or production packaging.
FROM --platform=$BUILDPLATFORM node:22-trixie-slim AS runtime-deps
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json server/
COPY web/package.json web/
RUN pnpm --filter @rivianmate/server... install --prod --frozen-lockfile
RUN pnpm --filter @rivianmate/server deploy --prod --legacy /prod/server

FROM node:22-trixie-slim
WORKDIR /app
ENV NODE_ENV=production PORT=4000
COPY --from=runtime-deps /prod/server/node_modules ./node_modules
COPY --from=runtime-deps /prod/server/package.json ./package.json
COPY --from=build /app/server/dist ./dist
COPY --from=build /app/server/drizzle ./drizzle
COPY --from=build /app/web/dist ./web-dist
# Shown in Settings → About; declared last so a new commit only changes this layer.
ARG GIT_COMMIT=""
ENV GIT_COMMIT=$GIT_COMMIT
EXPOSE 4000
# Use 127.0.0.1 to avoid localhost address-resolution differences.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/api/status').then(r => { if (!r.ok) process.exit(1) }).catch(() => process.exit(1))"
CMD ["node", "dist/index.js"]
