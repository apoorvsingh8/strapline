# Strapline hosted mode: an MCP server over HTTPS-fronted Streamable HTTP.
# Build:  docker build -t strapline .
# Run:    docker run -d --name strapline -p 8080:8080 -v strapline-data:/data \
#           -e PUBLIC_BASE_URL=https://strapline.example.com \
#           -e STRAPLINE_CLIENT_ID=... -e STRAPLINE_CLIENT_SECRET=... \
#           -e STRAPLINE_TIMEZONE=America/Los_Angeles strapline

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --no-audit --no-fund
COPY src ./src
COPY scripts/postbuild.mjs ./scripts/postbuild.mjs
RUN npm run build

FROM node:22-alpine
RUN apk add --no-cache su-exec
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    STRAPLINE_HOST=0.0.0.0 \
    STRAPLINE_DATA_DIR=/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh && mkdir -p /data && chown node:node /data
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:$PORT/healthz" >/dev/null || exit 1
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "dist/cli.js", "serve", "--http"]
