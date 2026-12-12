FROM oven/bun:1.4.4 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts
COPY tsconfig.json ./
COPY scripts ./scripts
COPY src ./src
COPY design/snow-webgl.js ./design/snow-webgl.js
RUN bun run build

FROM oven/bun:1.4.4
WORKDIR /app
COPY --from=build /app /app
RUN mkdir -p /app/data && chown bun:bun /app/data
USER bun
ENV PORT=8080 PARTY_DB=/app/data/party.sqlite
EXPOSE 8080
VOLUME ["/app/data"]
CMD ["bun", "run", "start"]
