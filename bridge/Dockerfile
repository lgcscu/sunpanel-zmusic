# syntax=docker/dockerfile:1

# 极音乐 · 小爱音箱桥接服务 官方镜像定义
# 合规说明：
# - 镜像内只包含服务端源码、Node.js 运行时与音频版 ffmpeg（自行精简编译），不内置任何小米账号、密码、Token、管理口令或个人路径；
# - 管理口令 ADMIN_TOKEN 与米家登录凭据只在运行时由使用者通过环境变量 / 扫码登录提供，并持久化在挂载卷 /data 中；
# - 默认以非 root 用户（node，UID 1000）运行，仅暴露 8099 端口。
#
# ffmpeg 说明：
# - ffmpeg 仅用于「中途投放 / 单文件多章节」的按需切片；从头播放与切歌全程原码透传，不调用 ffmpeg；
# - 多阶段构建只静态编译音频所需组件（HTTP/HTTPS/TLS 协议、常见音频 demuxer/decoder/parser、FLAC/MP3 输出与 libmp3lame、aresample 滤镜），
#   不带视频编解码、硬件加速、设备输入、滤镜全集与字体库，避免 Alpine 官方全功能 ffmpeg 拉入数十个无用依赖；
# - 若自行构建时不安装 ffmpeg，桥接仍可运行，只是中途投放会退化为从头播放（/api/health 不返回 slice-ffmpeg 能力）。

# 阶段一：静态编译精简版音频 ffmpeg（与运行阶段同一基础镜像，保证 musl ABI 一致）
FROM node:22-alpine AS ffmpeg-builder

ARG FFMPEG_VERSION=6.1.2

RUN apk add --no-cache \
      build-base \
      nasm \
      perl \
      pkgconf \
      xz \
      openssl-dev \
      lame-dev \
      opus-dev \
      libvorbis-dev \
      zlib-dev

WORKDIR /src
RUN wget -qO- "https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz" | tar -xJ --strip-components=1

RUN ./configure \
      --prefix=/usr/local \
      --enable-static \
      --disable-shared \
      --disable-everything \
      --disable-ffplay \
      --disable-ffprobe \
      --disable-doc \
      --disable-debug \
      --disable-stripping \
      --disable-devices \
      --disable-hwaccels \
      --disable-avdevice \
      --disable-postproc \
      --disable-swscale \
      --enable-gpl \
      --enable-version3 \
      --enable-pthreads \
      --enable-openssl \
      --enable-libmp3lame \
      --enable-libopus \
      --enable-libvorbis \
      --enable-protocol=http,https,tcp,tls,pipe,file \
      --enable-demuxer=aac,ac3,ape,asf,flac,matroska,mp3,mov,ogg,wav,wv \
      --enable-decoder=aac,ac3,alac,ape,flac,libopus,mp2,mp3,vorbis,wavpack,wmav1,wmav2,pcm_s16le,pcm_s24le,pcm_s32le,pcm_f32le,pcm_u8 \
      --enable-parser=aac,ac3,flac,mpegaudio,opus,vorbis \
      --enable-muxer=flac,mp3 \
      --enable-encoder=flac,libmp3lame \
      --enable-filter=aresample \
    && make -j"$(nproc)" \
    && make DESTDIR=/out install

# 构建期能力校验：二进制可运行、常见音乐格式解码器与切片所需协议/编码器齐备
RUN /out/usr/local/bin/ffmpeg -hide_banner -version \
    && /out/usr/local/bin/ffmpeg -hide_banner -encoders | grep -q 'flac' \
    && /out/usr/local/bin/ffmpeg -hide_banner -encoders | grep -q 'libmp3lame' \
    && /out/usr/local/bin/ffmpeg -hide_banner -protocols | grep -q 'https' \
    && /out/usr/local/bin/ffmpeg -hide_banner -filters | grep -q 'aresample' \
    && for c in aac ac3 alac ape flac libopus mp2 mp3 vorbis wavpack wmav1 wmav2; do \
         /out/usr/local/bin/ffmpeg -hide_banner -decoders | grep -q " $c " || exit 1; \
       done

# 阶段二：运行镜像，只拷入静态 ffmpeg 单文件，无需额外运行库或 LD_LIBRARY_PATH
FROM node:22-alpine

LABEL org.opencontainers.image.title="zmusic-bridge" \
      org.opencontainers.image.description="Playback session bridge for the ZMusic Sun-Panel V2 micro app" \
      org.opencontainers.image.source="https://github.com/lgcscu/sunpanel-zmusic" \
      org.opencontainers.image.url="https://github.com/lgcscu/sunpanel-zmusic" \
      org.opencontainers.image.documentation="https://github.com/lgcscu/sunpanel-zmusic/blob/main/bridge/README.md" \
      org.opencontainers.image.licenses="MIT"

COPY --from=ffmpeg-builder /out/usr/local/bin/ffmpeg /usr/local/bin/ffmpeg

ENV NODE_OPTIONS=--max-old-space-size=128 \
    NODE_ENV=production \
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
