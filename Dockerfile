# syntax=docker/dockerfile:1
# feiAI 镜像，一个 Dockerfile 出两个镜像：
#   docker build --target web    -t feiai-web .     网页和接口（也带着一次性的初始化脚本 setup/setup.mjs）
#   docker build --target worker -t feiai-worker .  生成任务和自动抠图
# 部署方式见 docs/deploy.md 和 deploy/docker-compose.yml。

ARG NODE_IMAGE=node:24-bookworm-slim

# ---------- 依赖 ----------
FROM ${NODE_IMAGE} AS deps
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN npm install -g pnpm@12.26.0 && pnpm config set store-dir /pnpm/store
WORKDIR /src
# 先只根据锁文件下载依赖，源码改动不会让这一层失效
# （store 放在镜像层里而不是 cache mount：CI 每次是新的构建机，cache mount 是空的，--offline 会找不到包）
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --offline

# ---------- 构建 ----------
FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1
RUN NEXT_OUTPUT=standalone pnpm --filter @feiai/web build \
 && node scripts/bundle.mjs /out

# Worker 的两个原生模块用 npm 单独装，不带整个 monorepo 的 node_modules
FROM ${NODE_IMAGE} AS worker-deps
ARG TARGETARCH
WORKDIR /app
COPY --from=build /out/worker/package.json ./
RUN --mount=type=cache,id=feiai-npm,target=/root/.npm \
    npm install --omit=dev --ignore-scripts --no-audit --no-fund \
 # onnxruntime-node 自带所有平台的库（约 300MB），只留当前平台的
 && ort=node_modules/onnxruntime-node/bin/napi-v6 && arch=$([ "$TARGETARCH" = "arm64" ] && echo arm64 || echo x64) \
 && find "$ort" -mindepth 1 -maxdepth 1 ! -name linux -exec rm -rf {} + \
 && find "$ort/linux" -mindepth 1 -maxdepth 1 ! -name "$arch" -exec rm -rf {} + \
 && test -f "$ort/linux/$arch/onnxruntime_binding.node"

# ---------- 运行时公共部分 ----------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    STORAGE_DIR=/data/storage \
    FONT_DIR=/data/fonts \
    CUTOUT_MODEL_DIR=/data/models
RUN apt-get update \
 # 中文字体（生成 Mock 示意图用）、PID 1 信号转发、时区数据
 && apt-get install -y --no-install-recommends fonts-wqy-microhei tini tzdata \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /data && chown node:node /data
LABEL org.opencontainers.image.source="https://github.com/began-zhao/feiAI" \
      org.opencontainers.image.licenses="Apache-2.0"
VOLUME /data
ENTRYPOINT ["/usr/bin/tini", "--"]

# ---------- 网页 ----------
FROM runtime AS web
LABEL org.opencontainers.image.title="feiai-web" \
      org.opencontainers.image.description="feiAI 网页、管理后台、开放接口和远程 MCP"
WORKDIR /app
ENV HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /src/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /src/apps/web/public/ocr ./apps/web/public/ocr
COPY --from=build --chown=node:node /src/apps/web/.next/static ./apps/web/.next/static
# 初始化脚本：建库、迁移、创建管理员（compose 里的 migrate 服务执行 node setup/setup.mjs）
COPY --from=build --chown=node:node /out/setup ./setup
COPY --from=build --chown=node:node /out/drizzle ./drizzle
ARG FEIAI_VERSION=dev
ENV FEIAI_VERSION=${FEIAI_VERSION}
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/web/server.js"]

# ---------- Worker ----------
FROM runtime AS worker
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-noto-cjk \
 && rm -rf /var/lib/apt/lists/*
ENV WORKER_FILM=on
LABEL org.opencontainers.image.title="feiai-worker" \
      org.opencontainers.image.description="feiAI 生成任务和自动抠图"
WORKDIR /app
COPY --from=worker-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /out/worker ./
ARG FEIAI_VERSION=dev
ENV FEIAI_VERSION=${FEIAI_VERSION}
USER node
CMD ["node", "worker.mjs"]
