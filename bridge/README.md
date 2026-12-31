# 极音乐 · 小爱音箱桥接服务（zmusic-xiaoai-bridge）

> 适用版本：v2.0.0 · 官方镜像：`ghcr.io/lgcscu/zmusic-xiaoai-bridge:2.0.0`（同时提供 `latest`）

这是「极音乐·有声书」Sun-Panel V2 微应用的可选配套服务：把当前播放的歌曲 / 有声书章节通过局域网投送到小爱音箱播放。**不启用小爱音箱投放时无需部署本服务**，微应用本体可独立使用。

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
    image: ghcr.io/lgcscu/zmusic-xiaoai-bridge:2.0.0
    container_name: zmusic-bridge
    restart: unless-stopped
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
  ghcr.io/lgcscu/zmusic-xiaoai-bridge:2.0.0
```

### 配置项说明

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8099` | 服务监听端口；修改后请同步调整端口映射与微应用中的桥接服务地址 |
| `DATA_DIR` | `/data` | 配置与登录凭据目录（`state.json`、`xiaomi.json`，权限 0600）；请务必挂载到持久卷 |
| `ADMIN_TOKEN` | 首次启动随机生成并打印在日志中 | 管理口令，同时用于桥接管理页与微应用「小爱音箱投放」设置页；每次启动都会按该环境变量重置口令哈希 |

> 忘记管理口令：修改 `ADMIN_TOKEN` 后重启容器，或在日志中查看首次启动打印的随机口令。修改 `ADMIN_TOKEN` 后，微应用设置页里的「桥接服务管理口令」也要同步更新。

### 数据卷与备份

- 容器只需一个持久化目录挂载到 `/data`（示例为 `./bridge-data`）；
- 其中 `state.json` 保存管理口令哈希、签名密钥、设备选择、拉流地址等；`xiaomi.json` 保存米家扫码后的登录凭据；
- 迁移或备份时打包该目录即可，**请勿把该目录提交到任何公开仓库**。

### 镜像标签与架构

- 标签：`2.0.0`（与微应用版本对应，推荐固定使用）、`latest`（跟随最新发布）；
- 架构：`linux/amd64`、`linux/arm64`（由 GitHub Actions 自动构建并推送至 GitHub Container Registry）；
- 镜像内置 `HEALTHCHECK`（每 30 秒访问容器内管理页），并以非 root 用户 `node`（UID 1000）运行。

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
   - 点击「获取音箱设备」，在「默认投放设备」中选择一台，点击「保存」；
8. **开始投播**：回到微应用卡片，点击顶行的 **MI** 图标即可把当前播放投送到小爱音箱（图标点亮并随播放旋转即表示正在投放），再次点击切回本机播放。

---

## 三、从源码构建镜像（可选）

```bash
cd bridge
docker build -t zmusic-xiaoai-bridge:2.0.0 .
docker run -d --name zmusic-bridge -p 8099:8099 \
  -e ADMIN_TOKEN='请替换为自定义强口令' \
  -v "$(pwd)/bridge-data:/data" \
  zmusic-xiaoai-bridge:2.0.0
```

本地自测（无需容器，Node.js ≥ 22）：

```bash
cd bridge
npm test        # node --test test/*.test.js
npm start       # 默认监听 8099，数据目录 ./data
```

---

## 四、接口与安全说明

- 除 `GET /`（管理页）与 `GET /api/stream`（带 HMAC 签名的音频流）外，所有 `/api/*` 都需要 `Authorization: Bearer <管理口令>`；`POST` 还必须带 `X-Requested-With: zmusic-bridge`，用于阻断跨站请求；
- 音频流地址由 HMAC-SHA256 签名，默认 30 分钟过期；桥接服务在转发时注入媒体库所需的认证头，支持 Range 分段请求；
- 所有接口按来源 IP 做频率限制；
- 服务只接受私网 IP 来源访问，启动日志不会打印任何账号密码或 Token；
- 本服务不连接除小米官方接口与你自己填写的媒体库地址以外的任何第三方服务。

### 常见问题

| 现象 | 排查 |
| --- | --- |
| 打开页面提示「仅允许局域网访问」 | 说明请求经过公网 / 反向代理后来源 IP 不是私网地址；请用局域网 IP 直接访问 |
| 提示「管理口令无效」 | 核对 `.env` 中的 `ADMIN_TOKEN` 与页面输入是否一致；修改后需重启容器 |
| 获取二维码失败 | 确认容器可访问 `account.xiaomi.com`（DNS / 网络） |
| 设备列表为空 | 先完成扫码登录；仍未出现时点击「刷新设备」，并确认米家账号下有小爱音箱 |
| 音箱提示无法播放 / 请检查网络 | 检查「音箱拉流地址」是否为音箱可直连的地址；在「投播自检」用直链音频验证；确认 Sun-Panel 与 NAS 在同一局域网 |
| 卡片上找不到 MI 图标 | 需要在「小爱音箱投放（可选）」中勾选「启用投放到小爱音箱」并保存 |

---

## 五、许可与声明

- 本服务源代码采用 [MIT License](../LICENSE)；
- 小米、米家、小爱音箱为小米公司的商标，本服务为第三方爱好者实现，与小米公司无关联、未获其背书；
- 协议实现参考了社区公开项目（`songloft-plugin-miot` / `lxserver`，Apache-2.0；`miservice`）的公开接口说明，仅用于设备兼容，未包含其账号或私有凭据；
- 请遵守所在地区法律法规及小米账号使用条款，仅用于自己合法拥有的设备与账号。
