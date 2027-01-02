# 极音乐 · 小爱音箱桥接服务（zmusic-bridge）

> 适用版本：v2.1.0 · 官方镜像：`ghcr.io/lgcscu/zmusic-bridge:2.1.0`（同时提供 `2.1`、`latest`）

这是「极音乐·有声书」Sun-Panel V2 微应用的可选配套服务：把音乐与有声书投送到小爱音箱播放，并由桥接服务接管整条播放会话（队列连播、自动切歌、暂停恢复、定时停止、有声书快进快退与拖动）。**不启用小爱音箱投放时无需部署本服务**，微应用本体可独立使用。

> **免责声明（请务必阅读）**
>
> 本项目属于比较基础的个人自托管实现，参考了 GitHub / 社区公开的小爱音箱 Docker 播放做法与接口说明，**仅供学习研究与个人自用**。
> 不保证长期稳定性，也**不保证不触发米家 / 小米账号风控**（例如频繁投流、频繁轮询可能触发验证码、限流或临时封禁），**建议使用小号尝试，风险自负**。
> 本项目不承诺「不会被检测」，请遵守所在地区法律法规及小米账号使用条款，仅用于自己合法拥有的设备与账号。

- 仅监听局域网：所有管理接口只接受私网来源（`10/8`、`172.16/12`、`192.168/16`、`127/8`、IPv6 ULA），不对公网开放；
- 账号安全：米家登录只走官方二维码扫码，**不接触、不保存小米账号密码**，扫码后的登录凭据仅保存在本地挂载卷；
- 镜像合规：镜像内不含任何账号、口令、Token 或个人路径，所有凭据都在运行时由使用者提供。

---

## 一、用现成镜像部署（推荐）

### 方式 A：`docker compose` + `.env`（标准做法）

```bash
mkdir -p /vol1/1000/docker/zmusic-bridge && cd /vol1/1000/docker/zmusic-bridge
# 把本仓库 bridge/docker-compose.yml 与 bridge/.env.example 放到该目录
cp .env.example .env
# 编辑 .env，把 ADMIN_TOKEN 改成自己的强口令（至少 12 位随机字符）
docker compose up -d
docker compose logs --tail=50      # 确认已启动且健康检查通过
```

### 方式 B：NAS 的 Compose 图形界面（不支持 `.env` 时）

在 Compose 模板里直接粘贴下面的内容，并把 `ADMIN_TOKEN` 改成自己的强口令：

```yaml
services:
  zmusic-bridge:
    image: ghcr.io/lgcscu/zmusic-bridge:2.1.0
    container_name: zmusic-bridge
    restart: unless-stopped
    # 镜像默认以非 root 用户 node(UID 1000) 运行，确保 ./bridge-data 对 1000 可写即可；
    # 若 NAS 目录属主固定为 root 且无法 chown，可按需添加 user: "0:0"
    ports:
      - "8099:8099"
    environment:
      PORT: "8099"
      DATA_DIR: /data
      ADMIN_TOKEN: "请替换为自定义强口令"
    volumes:
      - ./bridge-data:/data
```

### 方式 C：`docker run`

```bash
docker run -d --name zmusic-bridge --restart unless-stopped \
  -p 8099:8099 \
  -e ADMIN_TOKEN='请替换为自定义强口令' \
  -v "$(pwd)/bridge-data:/data" \
  ghcr.io/lgcscu/zmusic-bridge:2.1.0
```

### 配置项说明

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8099` | 服务监听端口；修改后请同步调整端口映射与微应用中的桥接服务地址 |
| `DATA_DIR` | `/data` | 配置与登录凭据目录（`state.json`、`xiaomi.json`、`sessions.json`、`streams.json`、`first-admin-token.txt`，权限 0600）；`xiaomi.json` 使用 AES-256-GCM 加密；请务必挂载到持久卷 |
| `ADMIN_TOKEN` | 首次启动随机生成并写入 `DATA_DIR/first-admin-token.txt` | 管理口令，同时用于桥接管理页与微应用「小爱音箱投放」设置页；不打印到 stdout/容器日志；读取后建议删除该文件；每次启动都会按该环境变量重置口令哈希（scrypt 存储） |
| `ZMUSIC_STREAM_TTL_MS` | `21600000`（6 小时） | 音频流令牌的滑动过期时间（毫秒）；每次成功拉流会续期到从现在起该时长，用于长章节跨过初始过期时间继续播放 |
| `ZMUSIC_ACCOUNT_BASE` | `https://account.xiaomi.com` | 小米账号服务地址（一般无需修改，仅测试/私有代理时使用） |
| `ZMUSIC_MINA_BASE` | `https://api2.mina.mi.com` | 小爱云端指令服务地址（一般无需修改） |
| `ZMUSIC_SLICE_AUDIO` | `auto` | 按需切片策略：`auto` 按源格式自动选择并逐级降级；`copy` 只用无损封装；`flac` 强制 FLAC 无损重编；`mp3` 强制 320k MP3 |
| `FFMPEG_PATH` | `ffmpeg` | ffmpeg 可执行文件路径；官方镜像已内置。不可用时服务正常启动，中途投放退化为从头播放 |

> 忘记管理口令：修改 `ADMIN_TOKEN` 后重启容器，或读取挂载目录下 `first-admin-token.txt`。修改 `ADMIN_TOKEN` 后，微应用设置页里的「桥接服务管理口令」也要同步更新。
> 安全建议：单账号只部署一个桥接实例；管理页旧版 `/api/play` 必须显式提供 `allowedHosts`，不得回源任意内网；跨网段时建议 HTTPS 或受信任内网访问。

### 数据卷与备份

- 容器只需一个持久化目录挂载到 `/data`（示例为 `./bridge-data`）；
- 其中 `state.json` 保存管理口令哈希、签名密钥、设备选择、拉流地址、`insecureHosts` 等；`xiaomi.json` 保存米家扫码后的登录凭据；`sessions.json` / `streams.json` 保存播放会话与流令牌（重启后恢复会话位置，但不会自动出声）；
- 迁移或备份时打包该目录即可，**请勿把该目录提交到任何公开仓库**。

### 镜像标签与架构

- 标签：`2.1.0`（与微应用版本对应，推荐固定使用）、`2.1`、`latest`（跟随最新发布）；
- 架构：`linux/amd64`、`linux/arm64`（由 GitHub Actions 自动构建并推送至 GitHub Container Registry）；
- 镜像默认以非 root 用户 `node`（UID 1000）运行，内置 `HEALTHCHECK`（每 30 秒访问容器内管理页）。宿主机挂载目录需对 UID 1000 可写；若某些 NAS 自动创建的目录属主固定为 root 且无法调整属主，可在 compose 中按需添加 `user: "0:0"`；
- 镜像已内置静态编译的精简音频版 `ffmpeg`（覆盖 FLAC / MP3 / M4A / M4B / WAV / OGG / APE / WMA 等常见音乐格式），仅用于中途投放与单文件多章节的按需切片，从头播放与切歌不调用它。

---

## 二、首次使用流程

1. **打开管理页**：浏览器访问 `http://<NAS 局域网 IP>:8099/`；
2. **输入管理口令**：填写部署时设置的 `ADMIN_TOKEN`，点击「保存并检测」；
3. **米家扫码登录**：点击「获取二维码」，用米家 App 扫码并在手机上确认；页面会自动检测登录状态；
4. **选择音箱**：点击「刷新设备」，勾选允许投播的小爱音箱，点击「保存所选」；
5. **填写音箱拉流地址（跨网段时必需）**：如果小爱音箱与 NAS 不在同一网段，或服务通过非局域网地址访问（例如反代域名），填写「音箱拉流地址」为音箱能够直接访问的 `http://<NAS 局域网 IP>:8099`，点击「保存」；同一网段可留空自动识别当前访问地址；
6. **投播自检**：在「投播自检」填入一个音箱可直连的音频 URL（例如媒体库里某首歌的直链），点击「投送到所选设备」，确认音箱开始播放；
7. **在微应用中启用**：打开 Sun-Panel →「极音乐·有声书设置」→ 展开「小爱音箱投放（可选）」，打开「启用投放到小爱音箱」，填写：
   - 桥接服务地址：`http://<NAS 局域网 IP>:8099`（必须是音箱可直连的地址）
   - 桥接服务管理口令：与 `ADMIN_TOKEN` 相同
   - 点击「刷新音箱设备」，在设备下拉框中选择一台（会标注离线设备），点击「保存」；
8. **HTTPS 音频源（可选）**：如果媒体库使用自签名 HTTPS 证书，在桥接管理页「HTTPS 证书校验例外」中填入其主机名（逗号分隔），仅对这些主机放宽证书校验；
9. **开始投播**：回到微应用卡片，点击顶行的 **MI** 图标即可把当前播放投送到小爱音箱（图标点亮并随播放旋转即表示正在投放），再次点击切回本机播放。

---

## 三、播放会话引擎（2.0 核心功能）

微应用在点击 MI 图标投放时，会把整条播放队列一次性提交给桥接服务（`POST /api/session/play`），之后由桥接托管整个播放会话：

- **队列与连播**：顺序循环 / 随机播放 / 单曲循环三种模式由桥接执行；一首播完自动切下一首并重新投流；
- **切歌**：音乐库的「上一首 / 下一首」是切歌（`prev` / `next`）；
- **有声书快进快退**：「上一首 / 下一首」按钮对应 ±N 秒（`seekRelative`，步长 15–90 秒在微应用设置中调节），跨章节时自动切到对应章节与偏移；
- **有声书拖动进度**：卡片进度条仅在**有声书**下可拖动（`seek`）；音乐投放到音箱时进度条为只读（音箱端无法精确跳转）；
- **暂停 / 恢复**：支持云端续播的机型直接暂停 / 继续；对暂停需要用 stop 的机型，桥接会记住位置并在恢复时重新投流偏移流续播（不会从头开始）；
- **定时停止**：按分钟 / 按曲目数 / 指定时刻三种定时由桥接执行，微应用关闭页面也会到点暂停；
- **重启恢复**：容器重启后会话变为 `interrupted` 状态，恢复上次曲目与位置但**不会自动出声**，等用户在卡片上点播放后续播；
- **断连与异常**：小米云短暂不可用时按 5s → 15s → 60s → 5min 退避重试并在卡片上给出 warning；投流后宽限期未检测到起播会自动重投一次，仍失败则提示用户检查设备后点播放重试。

### 音频流处理

- 微应用把歌曲 / 章节的媒体库直链登记到会话，桥接返回带 HMAC 签名的代理流地址给音箱；
- **从头播放与切歌（原码透传）**：直接按 Range 代理原文件，不转码、不切片、不调用 ffmpeg，NAS 几乎零负担；
- **中途投放 / 单文件多章节（按需切片）**：仅当队列项需要截取片段（`sliceMode: 'ffmpeg'`）时启动 ffmpeg：
  - 起止时间由 `startAt / endAt / totalDuration` 计算，`-ss <start> -t <len>` 精确截取；
  - 策略按源格式自动选择并逐级降级：FLAC 源 `copy-flac` → `flac`（`-c:a flac -compression_level 0` 无损重编）→ `mp3`（320k）；MP3 源 `copy-mp3` → `flac` → `mp3`；其他格式（m4a 等）`flac` → `mp3`；
  - 首字节超时 25 秒、ffmpeg 非 0 退出或策略不受支持时自动尝试下一策略；响应头 `X-Zmusic-Slice` 标明本次实际使用的策略；
- **降级**：旧版桥接无 `slice-ffmpeg` 能力时微应用拒绝中途投放并提示升级；新版桥接缺 ffmpeg（`/api/health` 的 `features` 不含 `slice-ffmpeg`）时中途投放退化为整文件从头播放，响应头 `x-zmusic-slice: none`，会话快照 `sliceMode: 'none'`，微应用据此在卡片提示；
- **单文件多章节有声书（m4b 等 `tracks.length === 1 && chapters.length > 1`）**：按章节时间轴切片，支持章节尾段落、跨章快进与拖动定位；
- **流令牌**：`<id>.<hmac>` 签名只含 id，过期时间保存在桥接本地并滑动续期，长时间播放单章不会因为初始令牌过期而断流；
- **回源安全**：只允许回源到会话登记的媒体库主机白名单（忽略端口），始终拦截云元数据地址（`169.254.169.254` 等）；重定向逐跳校验，跨主机时去掉 `Authorization`。

### 会话接口（供微应用与调试使用）

| 方法与路径 | 说明 |
| --- | --- |
| `POST /api/session/play` | 开始/替换会话：`{deviceId, queue, index, mode, startAt, allowedHosts, volume, timer}`。`queue[]` 每项支持 `{key,title,artist,url,headers,duration,startAt,endAt,totalDuration,audioId}`（`startAt/endAt/totalDuration` 用于单文件多章切片，单位秒） |
| `POST /api/session/command` | 下发命令：`{deviceId, action, ...}`；`action` 支持 `play`、`pause`、`next`、`prev`、`playIndex`、`restart`、`seek`、`seekRelative`、`setVolume`、`setMode`、`setQueue`、`setTimer`、`clearTimer`、`stop` |
| `GET /api/session?deviceId=xxx` | 读取当前会话快照；无会话时返回 `snapshot: null` |
| `GET /api/health` | 返回 `{ok, loggedIn, features: ['session-v1','stream-v2','slice-ffmpeg'], version}`；`slice-ffmpeg` 仅在 ffmpeg 可用时出现；微应用据此识别是否支持会话引擎与按需切片（旧版桥接自动降级到单曲 `/api/play`） |

快照字段：`deviceId, state(idle/playing/connecting/paused/interrupted/error), interrupted, index, queueLength, mode, trackKey, title, artist, duration, position, volume, timer, revision, error, warning, updatedAt, serverNow, sliceMode(full/ffmpeg/none), streamStart`。

---

## 四、从源码构建镜像（可选）

```bash
cd bridge
docker build -t zmusic-bridge:2.1.0 .
docker run -d --name zmusic-bridge -p 8099:8099 \
  -e ADMIN_TOKEN='请替换为自定义强口令' \
  -v "$(pwd)/bridge-data:/data" \
  zmusic-bridge:2.1.0
```

本地自测与长跑验证（无需容器，Node.js ≥ 22，零第三方依赖）：

```bash
cd bridge
npm test        # 30 个自动化用例：基础接口、会话引擎、ffmpeg 按需切片、安全加固、边界回归
npm run soak    # 稳定性长跑，默认 60 分钟；可用 SOAK_MINUTES=3 缩短冒烟
                # 例：SOAK_MINUTES=60 SOAK_REPORT=./soak.json npm run soak
npm start       # 默认监听 8099，数据目录 ./data
```

长跑脚本使用内置的假媒体源与假小米云（`test/fakes.js`），循环执行音乐连播、暂停恢复、外部停止、有声书快进快退/跨章、长章节跨令牌 TTL 续期、三种定时、队列同步与模式、重启恢复、小米云报错窗口、第二台机型等场景，并检查堆内存增长、流注册表数量与会话文件体积。2.0.0 发布前实测 60 分钟：36 轮 / 396 个步骤全部通过，0 失败；堆内存 9.1MB → 18MB（峰值 21.3MB），活动句柄峰值 10，流令牌条目峰值 14，`sessions.json` 约 1.2KB、`streams.json` 约 3KB。

---

## 五、接口与安全说明

- 除 `GET /`（管理页）与 `GET/HEAD /api/stream`（带 HMAC 签名的音频流）外，所有 `/api/*` 都需要 `Authorization: Bearer <管理口令>`；`POST` 还必须带 `X-Requested-With: zmusic-bridge`，用于阻断跨站请求；
- 管理口令使用 scrypt 加盐哈希存储（兼容旧版 SHA-256 并在校验通过后自动升级）；同一来源 IP 连续 10 次口令错误会被锁定 5 分钟，管理接口与流接口按来源 IP 限流（600 次/分钟）；
- 所有 `/api/session/play` 队列项都会校验：地址必须为 http/https、主机必须在 `allowedHosts` 白名单内、时长大于 0、队列不超过 500 项；请求体上限 512KB（其余接口 64KB）；
- `xiaomi` 客户端：同一设备云端指令串行并保持最小间隔（默认 380ms + 最高 120ms 抖动），serviceToken 剩余不足 3 小时主动续期，云端返回 401 时强制刷新令牌并重试一次，刷新失败进入 60 秒冷却不重复请求；
- 服务只接受私网 IP 来源访问（排除 169.254.* 链路本地），启动日志不会打印任何账号密码或 Token，首次随机管理口令只写入 `0600` 文件；`xiaomi.json` 使用 `state.secret` 派生的 AES-256-GCM 加密落盘；
- 管理口令校验使用异步 scrypt + 5 分钟短期缓存（避免阻塞事件循环）；回源与登录换票均固定解析 IP、逐跳校验主机白名单、跨主机剥离 `Cookie`/`Authorization`；并发流上限 96、全局连接上限 256；管理页带 CSP / nosniff / no-referrer 安全响应头；
- 本服务不连接除小米官方接口与你自己填写的媒体库地址以外的任何第三方服务。

### 常见问题

| 现象 | 排查 |
| --- | --- |
| 打开页面提示「仅允许局域网访问」 | 说明请求经过公网 / 反向代理后来源 IP 不是私网地址；请用局域网 IP 直接访问 |
| 提示「管理口令无效」 | 核对 `.env` 中的 `ADMIN_TOKEN` 与页面输入是否一致；修改后需重启容器 |
| 获取二维码失败 | 确认容器可访问 `account.xiaomi.com`（DNS / 网络） |
| 设备列表为空 | 先完成扫码登录；仍未出现时点击「刷新设备」，并确认米家账号下有小爱音箱 |
| 音箱提示无法播放 / 请检查网络 | 检查「音箱拉流地址」是否为音箱可直连的地址；在「投播自检」用直链音频验证；确认 Sun-Panel 与 NAS 在同一局域网 |
| 卡片提示「音箱未开始播放，请检查设备是否在线后点播放重试」 | 确认音箱在线且未被其他 App 占用；重试一次仍失败可重启音箱或稍后再试（频繁重试可能触发风控，建议间隔操作） |
| 卡片提示「登录态已过期，请重新扫码」 | 小米登录凭据失效，打开桥接管理页重新扫码登录 |
| 卡片提示「音频源返回 HTTP 401/403/404」 | 媒体库账号/令牌失效或该曲目不存在，先在微应用本机播放确认媒体库连接正常 |
| 卡片提示「当前桥接服务不支持从播放位置中途投放：请升级桥接服务到 2.1.0」 | 桥接仍是 2.0.0 或更早版本，不支持按需切片；升级桥接镜像到 `2.1.0`，或先回到曲目开头再投放 |
| 卡片提示「桥接服务缺少 ffmpeg，无法从原位置续播，已改为从头播放」 | 桥接 2.1.0 容器缺少 ffmpeg（例如自行构建未安装）；换用官方镜像，或自行在镜像中安装 ffmpeg 后重启 |
| 自签名 HTTPS 媒体库无法回源 | 在桥接管理页「HTTPS 证书校验例外」填入该主机名（仅对该主机放宽校验） |
| 容器反复重启，日志报 `EACCES: permission denied, open '/data/.state.json...'` | 宿主机挂载目录对容器默认用户 node(1000) 不可写：执行 `chown -R 1000:1000 <挂载目录>`；若无法调整目录属主，可在 compose 中按需添加 `user: "0:0"` |
| 卡片上找不到 MI 图标 | 需要在「小爱音箱投放（可选）」中勾选「启用投放到小爱音箱」并保存 |

---

## 六、许可与声明

- 本服务源代码采用 [MIT License](../LICENSE)；
- 小米、米家、小爱音箱为小米公司的商标，本服务为第三方爱好者实现，与小米公司无关联、未获其背书；
- 协议实现参考了社区公开项目（`songloft-plugin-miot` / `lxserver`，Apache-2.0；`miservice`）及其他公开的小爱音箱 Docker 播放项目的接口说明，仅用于设备兼容，未包含其账号或私有凭据；
- 本项目属于比较基础的项目，**仅供学习研究与个人自托管使用**，不保证稳定性，不保证不触发小米账号风控，建议使用小号尝试并自行承担风险；
- 请遵守所在地区法律法规及小米账号使用条款，仅用于自己合法拥有的设备与账号。
