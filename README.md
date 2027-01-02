# 极音乐·有声书 Sun-Panel 微应用

![Sun-Panel V2](https://img.shields.io/badge/Sun--Panel-V2-orange)
![Subsonic](https://img.shields.io/badge/Subsonic-compatible-green)
![Audiobookshelf](https://img.shields.io/badge/Audiobookshelf-native--API-purple)
![Version](https://img.shields.io/badge/version-2.1.0-blue)
![License](https://img.shields.io/badge/license-MIT-blue)

**音乐 + 有声书**，一套界面都能播。在 Sun-Panel V2 里，同一组卡片既能放 Subsonic 标准音乐库（媒体库 1 / 2，可接极音乐、Navidrome 等），也能直连 **Audiobookshelf 官方 API** 听书（媒体库 3，填 API 密钥即可，无需第三方网关）。切换媒体库后，卡片控件、歌词 / 章节区和乐库页一起切换。可选的小爱音箱投放，把正在播放的声音送到小米音箱。

## 快速上手

1. 确认已安装 Sun-Panel V2，并有一个 Subsonic 兼容媒体库（极音乐默认端口 `8025`，Navidrome 默认 `4533`）或 Audiobookshelf（官方 API 默认 `13378`）。
2. 前往 [Releases](https://github.com/lgcscu/sunpanel-zmusic/releases) 下载 `lgcscu-zmusic-2.1.0.zip`，在 Sun-Panel 中导入安装，或通过应用商店安装。
3. 添加「极音乐·有声书 · 正在播放」小部件，选 **2×2、2×4 或 4×4** 尺寸；打开设置页填写媒体库地址与凭据，点「测试连接」，确认可用后勾选「使用此媒体库」并保存。
4. 卡片上点播放即可。右上角品牌图标打开乐库页，红心、切库、定时、小爱投放都在右上一排。

> 浏览器在外网访问时，记得在设置页填写「播放地址（外网 HTTPS，可选）」，音频和封面由浏览器直连该地址；内网 JSON 接口走 Sun-Panel 后端透传。

## 预览（v2.0.0 商店图集，v2.1.0 界面未变，按顺序共 5 张）

| 1 · 总览 | 2 · 音乐卡片按键注解 |
| --- | --- |
| ![总览](docs/screenshots/01-overview.png) | ![音乐卡片按键注解](docs/screenshots/02-music.png) |

| 3 · 尺寸与外观 | 4 · 有声书卡片按键注解 |
| --- | --- |
| ![尺寸与外观](docs/screenshots/03-guide.png) | ![有声书卡片按键注解](docs/screenshots/04-audiobook.png) |

| 5 · 连接与设置 |
| --- |
| ![连接与设置](docs/screenshots/05-config.png) |

> 5 张图可直接用于商店「应用图集」，均为 4:3、1600×1200 PNG、单张不超过 2 MB。中英文简介与商店表单见 [`docs/RELEASE_NOTES_v2.1.0.md`](docs/RELEASE_NOTES_v2.1.0.md)（v2.0.0 资料见 [`docs/RELEASE_NOTES_v2.0.0.md`](docs/RELEASE_NOTES_v2.0.0.md)），图集说明见 [`docs/screenshots/README.md`](docs/screenshots/README.md)。

## 功能

### 正在播放卡片

- **三种尺寸**：`2×2`、`2×4`、`4×4`，按 Sun-Panel 的「行 × 列」排版。
  - `2×2` 紧凑：没有歌词区，底部 5 个控件（无播放模式），曲目清单每页 5 首。
  - `2×4` 推荐：左侧封面、右侧歌曲信息 + 单行歌词 + 常显进度条；音乐 6 个控件，有声书 4 个；曲目清单每页 5 首。
  - `4×4` 大屏：大封面 + 单行大歌词；曲目清单每页 11 首，章节清单可翻页。
  - 旧的 `1×2 / 2×1 / 1×full` 已移除，用到这些尺寸的旧卡片会提示调整为 `2×2` 或更大。
- **右上角按键常显**：定时剩余（有定时时）、红心收藏、切换媒体库（本卡配置了两套及以上媒体库时）、小爱音箱投放（启用后）、打开乐库。
- **三种封面样式**：方形专辑封面（默认）、黑胶唱片、纯黑胶碟片（中心为当前媒体库图标）。黑胶与碟片播放时唱片转动；封面缺失或加载失败用当前媒体库图标兜底。
- **曲目清单 / 章节清单**：方形封面点左上角圆点，黑胶 / 碟片点唱针，展开清单并翻页选曲（书）。清单提供「首页 / 上一页 / 下一页 / 尾页」与「第几首 / 共几首」。
- **常显进度条**：歌词下方常驻进度条，蓝色进度随播放前进，可点按或拖动定位（投放到小爱音箱时音乐进度条只读，有声书仍可拖动）。
- **单行歌词**：`2×4 / 4×4` 的音乐卡片显示当前句，随播放滚动；优先 `getLyricsBySongId`，不支持时退回 `getLyrics` 或显示「暂无歌词」。
- **底部控件**：
  - 音乐 `2×4 / 4×4` 6 个：随便听听、播放模式、上一首、播放 / 暂停、下一首、定时停止。
  - 音乐 `2×2` 5 个：去掉播放模式。
  - 有声书 4 个：后退、播放 / 暂停、前进、定时停止。
  - 播放模式三态循环：顺序循环 → 随机播放 → 单曲循环，点一下切一档。
- **悬停 / 点按显示控件**：桌面端鼠标移入卡片显示控件，移出收起；手机等触屏点一下卡片显示控件，顶行按键与进度条可直接操作，点卡片外或空闲 4 秒自动收起。
- **定时停止**：按时长（15 / 30 / 60 分钟或 1–600 分钟自定义）、按曲目（播完当前 / 3 首 / 5 首）或按时刻停止；有定时时右上角显示剩余时间，刷新后可恢复。
- **系统媒体控制（Media Session）**：向系统媒体键与锁屏控件提供歌名、歌手、专辑、封面、状态与进度。
- **红心收藏**：点右上角红心调用 Subsonic `star` / `unstar`；有声书里红心对应章节书签。

### 音乐库主页面（媒体库 1 / 2）

- **五个标签**：最近添加、所有专辑、歌手、歌单、搜索。
- **当前页筛选**：在「最近添加 / 所有专辑 / 歌手 / 歌单」页点「搜索」或按回车，只筛选当前页已加载的数据，显示「当前页筛选「关键词」：命中 N / 共 M」；切换标签自动清除。「搜索」页走全局 `search3`，返回歌曲 / 专辑 / 歌手三块。
- **分页与跨页选择**：歌曲清单显示总数、页码与当前区间，支持「« ‹ › »」四向翻页、「全选本页」与跨页勾选。
- **批量操作二次确认**：加入所选、移出所选、全部加入、全部移出都会弹出确认并写明数量。
- **歌单管理**：新建、编辑、删除歌单，歌单内移除歌曲；歌曲、专辑、歌手与搜索结果里都能「加入歌单」或「仅加入队列」。
- **底部播放条**：与卡片共用同一个 `<audio>` 实例，带音量滑块与「淡入淡出」（默认开启）。

### 有声书（媒体库 3 · Audiobookshelf）

- 官方 `/api` REST + Bearer Token 直连，不需要第三方 Subsonic 兼容网关。
- 标签为「继续收听 / 有声书库 / 系列 / 收藏 / 搜索」，书籍列表显示已听 / 剩余 / 已听完。
- 卡片用章节清单代替歌词，当前章节点亮；书无封面时用枣红通用封面。
- 快退 / 快进秒数可在设置里按 15–90 秒设置；支持按章节定时停止。
- 打开书籍按服务端进度续播到对应章节与偏移，播放中定期回写进度；支持章节书签；兼容单文件多章节（m4b）。

### 设置页

- **连接设置**：一行三个标签配置媒体库 1 / 2 / 3，各自「测试连接」，保存后折叠。
- **小爱音箱投放（可选）**：填桥接服务地址与管理口令，获取并选择音箱。
- **卡片显示**：顶部实时预览；卡片图标、封面样式、卡片底色（封面背景 / 毛玻璃 / 纯色底 + 色卡与 10–100% 不透明度）、卡片圆角（跟随系统 / 8px / 16px / 24px）。
- **播放控件**：按媒体库 1 / 2 / 3 切换；音乐库开关歌词显示，有声书库设置快退快进秒数。
- **版本与更新提示**：右上角显示当前版本，启动时静默检查 GitHub 最新 Release。
- **深色模式与中英文**：跟随 Sun-Panel 主题，内置 `zh-CN` 与 `en-US`。

## 小爱音箱投放（可选）

小爱音箱不能直接播放 NAS 上的音频，需要一个桥接服务做中转。桥接服务是一个纯 Node 22 的小程序，已发布 Docker 镜像，部署在局域网即可：

```yaml
services:
  zmusic-bridge:
    image: ghcr.io/lgcscu/zmusic-bridge:2.1.0
    container_name: zmusic-bridge
    restart: unless-stopped
    # 镜像默认以非 root 用户 node(UID 1000) 运行，确保 ./bridge-data 对 1000 可写即可；
    # 若宿主机自动创建的目录属主为 root 且无法 chown，可按需添加 user: "0:0"
    ports:
      - "8099:8099"
    environment:
      PORT: "8099"
      DATA_DIR: /data
      ADMIN_TOKEN: "${ADMIN_TOKEN:?请先在 .env 中设置 ADMIN_TOKEN 管理口令}"
    volumes:
      - ./bridge-data:/data
    security_opt:
      - no-new-privileges:true
```

1. 在 NAS 上新建目录，保存上面的 `docker-compose.yml`，同目录 `.env` 写一行 `ADMIN_TOKEN=你的管理口令`，执行 `docker compose up -d`。若 NAS 的 Compose 界面不支持 `.env` 变量插值，改用 [`bridge/nas-compose.yml`](bridge/nas-compose.yml) 直接填写强口令；不设置 `ADMIN_TOKEN` 也可启动，首次启动会随机生成口令写入挂载目录的 `first-admin-token.txt`。
2. 浏览器打开 `http://NAS地址:8099`，输入管理口令，按页面提示用米家扫码登录并选择音箱，记下页面显示的音箱拉流地址。
3. 微应用设置页填「桥接服务地址」与「管理口令」，点「刷新音箱设备」选中音箱（会标注离线设备）后保存。
4. 卡片右上角出现 MI 图标，点一下投放；投放中图标旋转，再点切回本机播放。

投放后整条播放队列交给桥接服务托管：自动连播与切歌、暂停恢复、定时停止、有声书 ±秒快进快退与跨章都在音箱端执行，关掉微应用页面也会继续。音乐卡片的「上一首 / 下一首」是切歌，进度条在音箱模式下只读；有声书的「上一首 / 下一首」是快退 / 快进，进度条可拖动。容器重启后会话恢复为「已中断」，点播放从原位置续播。

音频流处理：从头播放与切歌全程**原码透传**，不转码、不切片；只有「中途投放」与单文件多章节（m4b）才由镜像内置的 ffmpeg 按需切片，优先无损封装，失败自动改用 FLAC 无损重编，最后兜底 320k MP3。

> **免责声明**：小爱音箱桥接属于比较基础的个人自托管实现，参考了社区公开的小爱音箱 Docker 播放做法，仅供学习研究与个人使用；不保证长期稳定性，也不保证不触发米家 / 小米账号风控，建议使用小号尝试，风险自负。

完整的 compose 示范、NAS 图形 Compose 写法、`docker run` 命令、配置项、会话接口与备份说明见 [`bridge/README.md`](bridge/README.md)。米家登录与账号凭据只保存在桥接服务本地，微应用不接触小米账号；不启用投送不影响其他功能。

## 卡片设置速查

| 配置项 | 说明 |
| --- | --- |
| 卡片显示 | 实时预览、卡片图标、封面样式、卡片底色、不透明度、卡片圆角 |
| 卡片图标 | 跟随媒体库（默认）/ 极音乐 / Navidrome / Audiobookshelf |
| 封面样式 | 方形专辑封面 / 黑胶唱片 / 纯黑胶碟片 |
| 卡片底色 | 封面背景（默认，取当前封面主色生成模糊色块）/ 纯色底（12 色色卡 + 自定义取色 + 10–100% 不透明度） |
| 播放控件 · 媒体库 1 / 2 | 歌词显示开关 |
| 播放控件 · 媒体库 3 | 有声书快退 / 快进时间，15–90 秒 |

## 安装与构建

### 导入现成安装包

1. 前往 [Releases](https://github.com/lgcscu/sunpanel-zmusic/releases) 下载 `lgcscu-zmusic-2.1.0.zip`。
2. 在 Sun-Panel 中导入，或通过应用商店安装。
3. 添加「极音乐·有声书 · 正在播放」小部件并进入设置页。

### 从源码打包 / 开发预览

```bash
npm install
npm run gen        # 生成 app.json 并编译语言包
npm run build      # 构建 main.js
npm run pack       # 生成 packages/lgcscu-zmusic-<version>.zip
npm run dev        # 开发预览
```

### 桥接服务（源码 / Docker）

```bash
cd bridge
npm test           # 运行桥接服务测试
npm start          # 使用本机 Node 22 启动
docker build -t zmusic-bridge:2.1.0 .
```

## 应用内配置

连接设置用三个标签配置媒体库 1 / 2 / 3，每个库双列表单，带独立的「测试连接」。保存后折叠成一行，可快速切换或「展开修改」。

| 媒体库 | 类型 | 说明 |
| --- | --- | --- |
| 媒体库 1 | Subsonic 兼容 | 任意兼容 Subsonic / OpenSubsonic 的服务端，重点匹配极音乐（默认 8025） |
| 媒体库 2 | Subsonic 兼容 | 同上，重点匹配 Navidrome（默认 4533） |
| 媒体库 3 | Audiobookshelf 专用 | 官方 `/api` + Bearer Token，填 API 密钥，不填账号密码 |

| 配置项 | 媒体库 1 / 2（Subsonic） | 媒体库 3（Audiobookshelf） |
| --- | --- | --- |
| 服务地址（内网 / 后端可达） | 如 `http://192.168.1.10:8025` 或 `:4533` | 官方默认端口 `13378`，自定义端口以实际为准，不加 `/api` 后缀 |
| 播放地址（外网 HTTPS，可选） | 如 `https://music.example.com`，留空则同服务地址 | 同上；封面与音频由浏览器带 `?token=` 直连 |
| 账号 / 密码 | 媒体库专用账号（不是 NAS 登录密码） | 不需要 |
| API 密钥 | 不需要 | Audiobookshelf 用户 API Token（网页端 设置 → 用户 → 账号） |

## 隐私与安全

- 账号、密码与 API 密钥只保存在当前登录账号的私有数据节点 `config.zmusic`（`scope: user`、`isPublic: false`），保存时加密（优先 Web Crypto AES-GCM，普通 http 环境回退流加密），运行时还原；内网 / 外网地址明文保留以便回显。
- 前端可逆加密用于避免凭证明文落盘，不等同服务端 KMS 级保密，请勿存放高敏感凭证。
- Subsonic 请求认证使用 `md5(password + salt)`，不在网络中传明文密码。
- 曲库 JSON 走平台 `spCtx.api.network.request` 后端透传；音频与封面由浏览器直连你填写的播放地址。
- 应用不连任何第三方服务，不收集、不上传用户数据；米家账号只在桥接服务本地使用。

## 技术说明

- **应用标识**：`microAppId: lgcscu-zmusic`（作者 `lgcscu` + 应用名 `zmusic`）。
- **组件**：`zmusic-config`、`zmusic-main`、`zmusic-now-playing`。
- **网络白名单**：默认 `networkDomains: ['*']`，因为每个用户的 NAS 地址不同。需要收紧时打包指定：

  ```bash
  ZMUSIC_HOSTS="192.168.1.10,192.168.1.10:8025,music.example.com" npm run pack
  ```

- **目录结构**：

  ```text
  .
  ├── bridge/                 # 小爱音箱桥接服务（Node 22 + Dockerfile + compose）
  ├── config/                 # 应用与组件配置
  ├── src/
  │   ├── components/         # 三个 Web Component
  │   └── lib/                # Subsonic / ABS 客户端、播放器、音箱投放
  ├── locales/                # 中英文语言包
  ├── public/                 # 图标
  ├── docs/screenshots/       # 商店图集（5 张；历史图在 legacy/）
  └── packages/               # 打包产物（构建生成）
  ```

## 已知限制

- 音频与封面由浏览器直接访问「播放地址」；浏览器访问不到该地址时，列表能看但不能播。
- Subsonic 服务端没开放某些接口（如 `getArtists`、`getLyricsBySongId`）时会提示或自动降级，不影响播放。
- 「最近添加 / 所有专辑 / 歌手 / 歌单」的当前页筛选只针对已加载数据；「所有专辑」单次最多 200 张。
- 切换媒体库会停止播放并清空队列，避免跨库歌曲 ID 冲突。
- 版本更新检查依赖公网访问 GitHub Releases API，内网或离线环境不显示更新提示。
- 红心与歌单写入依赖服务端的 `star` / `unstar` 与歌单写接口；服务端未实现时会提示失败且不改服务端数据。
- Media Session 需要 HTTPS 或 `localhost`；纯 HTTP 内网访问时浏览器不会接管媒体键。
- 定时停止靠插件自身播放器实现，本机播放时需要保持 Sun-Panel 页面打开；投放到小爱音箱时定时由桥接服务执行，关掉页面也会到点停止。
- 小爱音箱投放要求桥接服务与音箱在同一局域网，且音箱能访问桥接服务填写的拉流地址。
- 小爱音箱投放依赖社区公开的云端接口实现，不保证长期可用；不保证不触发小米账号风控，建议使用小号尝试，风险自负。
- 投放到小爱音箱时：音乐进度条只读（音箱端无法精确跳转）；有声书快进快退在切片模式下按章节时间轴定位；容器重启后需手动点播放续播。
- 旧版桥接（2.0.0）不支持按需切片：从播放位置中途投放会被拒绝并提示升级桥接到 2.1.0，从头播放与切歌不受影响；新版桥接缺 ffmpeg 时中途投放退化为从头播放并在卡片提示。

## 常用命令

```bash
npm run dev        # 开发预览
npm run build      # 构建
npm run pack       # 打包正式版
npm run lint       # 代码检查
npm run clean      # 清理构建产物
```

## 许可证与鸣谢

- 源代码采用 [MIT License](LICENSE)。
- 应用图标为极音乐官方图标，版权归极空间所有，仅用于标识兼容对象，详见 [NOTICE](NOTICE)。
- 基于 [Sun-Panel 微应用模板](https://github.com/Sun-Panel/microapp-hello-world) 与 [Subsonic API](http://www.subsonic.org/pages/api.jsp)；桥接服务的实现参考见 [`bridge/README.md`](bridge/README.md)。
