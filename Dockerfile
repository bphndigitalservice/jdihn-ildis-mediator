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
  --compile-autoload-dotenv \
  && chmod 555 /out/jdihn-ildis-forwarder

FROM debian:bookworm-slim AS layout
RUN mkdir -p /data /ildis/common/dokumen /home/forwarder /config \
  && chown -R 10001:10001 /data /ildis/common/dokumen /home/forwarder /config

FROM gcr.io/distroless/base-debian12 AS runtime

COPY --from=layout --chown=10001:10001 /data /data
COPY --from=layout --chown=10001:10001 /ildis/common/dokumen /ildis/common/dokumen
COPY --from=layout --chown=10001:10001 /home/forwarder /home/forwarder
COPY --from=layout --chown=10001:10001 /config /config
COPY --from=build --chown=10001:10001 /out/jdihn-ildis-forwarder /jdihn-ildis-forwarder

USER 10001:10001
WORKDIR /home/forwarder

ENV PORT=8787 \
    HOME=/home/forwarder \
    MAPPING_DB_PATH=/data/mapping.sqlite \
    MAPPER_PATH=/config/mapper.json \
    ILDIS_DOKUMEN_DIR=/ildis/common/dokumen

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["/jdihn-ildis-forwarder", "--healthcheck"]

ENTRYPOINT ["/jdihn-ildis-forwarder"]
