# syntax=docker/dockerfile:1

# ---- dependencies -----------------------------------------------------------
FROM node:22-bookworm-slim AS deps
WORKDIR /app
# better-sqlite3 falls back to a source build on this image; keep the toolchain
# in the deps stage only, so the runtime image never carries a compiler.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ---- build ------------------------------------------------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ---- runtime ----------------------------------------------------------------
FROM node:22-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATABASE_PATH=/data/requester.db

# A fixed UID, because the SQLite file's owner must not change between rebuilds.
RUN groupadd --gid 1001 requester \
 && useradd --uid 1001 --gid requester --no-create-home --shell /usr/sbin/nologin requester

COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/drizzle ./drizzle
# Only the scripts the container actually runs. Copying scripts/ wholesale also
# ships the verification harness (throwaway secrets, a seed that deletes a
# database) into the production image, which the hardened posture here does not
# want lying around unused.
COPY --from=build /app/scripts/entrypoint.mjs ./scripts/entrypoint.mjs
COPY --from=build /app/scripts/migrate.mjs ./scripts/migrate.mjs
COPY --from=build /app/scripts/backup.mjs ./scripts/backup.mjs
# Next only traces the drizzle-orm subpaths the app imports, which omits the
# migrator that scripts/migrate.mjs needs. The full package is small.
COPY --from=build /app/node_modules/drizzle-orm ./node_modules/drizzle-orm

# Create and own the volume mount point BEFORE VOLUME declares it, or the first
# boot fails with SQLITE_CANTOPEN because the image never made the directory as
# this UID.
RUN mkdir -p /data /app/.next/cache \
 && chown -R 1001:1001 /data /app/.next/cache \
 && chmod 0700 /data

VOLUME ["/data"]

USER 1001:1001

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["node", "scripts/entrypoint.mjs"]