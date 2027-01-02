# syntax=docker/dockerfile:1

# 极音乐 · 小爱音箱桥接服务 官方镜像定义
# 合规说明：
# - 镜像内只包含服务端源码、Node.js 运行时与 ffmpeg（系统软件包），不内置任何小米账号、密码、Token、管理口令或个人路径；
# - 管理口令 ADMIN_TOKEN 与米家登录凭据只在运行时由使用者通过环境变量 / 扫码登录提供，并持久化在挂载卷 /data 中；
# - 默认以非 root 用户（node，UID 1000）运行，仅暴露 8099 端口。
#
# ffmpeg 说明：
# - ffmpeg 仅用于「中途投放 / 单文件多章节」的按需切片；从头播放与切歌全程原码透传，不调用 ffmpeg；
# - 若自行构建时不安装 ffmpeg，桥接仍可运行，只是中途投放会退化为从头播放（/api/health 不返回 slice-ffmpeg 能力）。

FROM node:22-alpine

# 按需切片组件（可选）：默认镜像内置，缺失时桥接自动退化
RUN apk add --no-cache ffmpeg

LABEL org.opencontainers.image.title="zmusic-bridge" \
      org.opencontainers.image.description="Playback session bridge for the ZMusic Sun-Panel V2 micro app" \
      org.opencontainers.image.source="https://github.com/lgcscu/sunpanel-zmusic" \
      org.opencontainers.image.url="https://github.com/lgcscu/sunpanel-zmusic" \
      org.opencontainers.image.documentation="https://github.com/lgcscu/sunpanel-zmusic/blob/main/bridge/README.md" \
      org.opencontainers.image.licenses="MIT"

ENV NODE_ENV=production \
    PORT=8099 \
    DATA_DIR=/data \
    ZMUSIC_SLICE_AUDIO=auto

WORKDIR /app

# 只复制运行所需的文件（package.json 无第三方依赖，无需 npm install）
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src

RUN mkdir -p /data && chown -R node:node /data /app

USER node

VOLUME ["/data"]
EXPOSE 8099

# 管理页 / 返回 200 即视为存活（容器内访问来源为 127.0.0.1，属于允许的局域网来源）
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/" || exit 1

CMD ["node", "src/index.js"]
