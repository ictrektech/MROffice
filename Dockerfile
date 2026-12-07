FROM node:22-bookworm-slim AS frontend
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/playground/package.json apps/playground/package.json
COPY packages/code/package.json packages/code/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/docs/package.json packages/docs/package.json
COPY packages/pdf/package.json packages/pdf/package.json
COPY packages/sheets/package.json packages/sheets/package.json
COPY packages/slides/package.json packages/slides/package.json
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund --loglevel=warn
COPY apps/playground apps/playground
COPY apps/mcp/src/formats.ts apps/mcp/src/formats.ts
COPY apps/mcp/src/live-merge.ts apps/mcp/src/live-merge.ts
COPY packages packages
COPY i18n i18n
COPY fonts fonts
COPY tsconfig.base.json ./
RUN MROFFICE_VOS_BUILD=1 npm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    MROFFICE_MCP_AUTH=vos \
    MROFFICE_MCP_ENGINE=none \
    MROFFICE_MCP_LISTEN_HOST=0.0.0.0 \
    MROFFICE_MCP_DATA_DIR=/data \
    MROFFICE_MCP_EDITOR_DIST=/app/editor \
    MROFFICE_MCP_PUBLIC_URL=http://mroffice:3410
COPY apps/mcp/package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY apps/mcp/src ./src
COPY --from=frontend /src/apps/playground/dist ./editor
COPY LICENSE NOTICE.md THIRD_PARTY_NOTICES.md ./
USER node
EXPOSE 3410
CMD ["node", "src/cli.ts", "--http"]
