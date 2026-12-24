# syntax=docker/dockerfile:1

FROM oven/bun:1.5.0 AS build
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY tsconfig.json ./
COPY src ./src

# bun compile is AOT: TypeScript is type-checked, then compiled to machine code
# for the platform this build runs on. The executable does not load .env unless
# --compile-autoload-dotenv is set.
RUN bun compile ./src/index.ts \
  --outfile /out/jdihn-ildis-forwarder \
  --minify \
  --sourcemap=none \
  --compile-autoload-dotenv

FROM debian:bookworm-slim AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --system --uid 10001 --create-home --home-dir /app --shell /usr/sbin/nologin forwarder \
  && mkdir -p /data /ildis/common/dokumen \
  && chown -R forwarder:forwarder /data /ildis/common/dokumen /app

WORKDIR /app
COPY --from=build /out/jdihn-ildis-forwarder /app/jdihn-ildis-forwarder

USER forwarder

ENV PORT=8787 \
    MAPPING_DB_PATH=/data/mapping.sqlite \
    ILDIS_DOKUMEN_DIR=/ildis/common/dokumen

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT}/health" || exit 1

CMD ["/app/jdihn-ildis-forwarder"]
