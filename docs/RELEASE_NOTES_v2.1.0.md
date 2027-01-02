# v2.1.0 微应用商店上架资料（中英文简介 / 更新日志）

- 应用名称：极音乐·有声书（ZMusic · Audiobooks）
- 应用标识（microAppId）：`lgcscu-zmusic`
- 版本号：`2.1.0`
- 更新日期：2027-01-02
- 开发者：`lgcscu`
- 安装包：`packages/lgcscu-zmusic-2.1.0.zip`
- 开源仓库：<https://github.com/lgcscu/sunpanel-zmusic>
- 反馈方式：GitHub Issues <https://github.com/lgcscu/sunpanel-zmusic/issues>
- 分类：影音 · 免费 · 不含内购
- 配套桥接：`ghcr.io/lgcscu/zmusic-bridge:2.1.0`（与微应用版本号对齐）

---

## 一、中文简介（商店表单可直接复制）

### 一句话简介（≤ 30 字）

音乐 + 有声书，一套界面都能播。

### 应用简介（≤ 250 字）

极音乐·有声书是 Sun-Panel V2 微应用，一套界面同时播放音乐和有声书。媒体库 1 / 2 接 Subsonic 兼容服务（极音乐、Navidrome 等），媒体库 3 直连 Audiobookshelf 官方 API。卡片有 2×2、2×4、4×4 三种尺寸，方形封面、黑胶、纯黑胶三种样式，带常显进度条、单行歌词、曲目与章节清单、定时停止。可选的小爱音箱投放，把声音送到小米音箱；本版从头播放与切歌全程原码透传，仅中途投放按需切片。凭证加密保存在当前账号的私有节点。

> 本项目为个人开发者基于 Sun-Panel V2 开发的第三方应用，非极空间官方应用。

---

## 二、英文简介（Store listing copy）

### Short description（one line）

Music and audiobooks in one now-playing card for Sun-Panel V2.

### Full description（≤ 250 characters）

ZMusic · Audiobooks for Sun-Panel V2: Subsonic music and native Audiobookshelf API in one card. Three sizes, three cover styles, lyrics, timer, optional XiaoAi speaker output. 2.1.0 passes audio through untouched and slices only on mid-track cast.

> This is an independent third-party app for Sun-Panel V2 and is not an official ZSpace application.

---

## 三、应用图集

沿用 v2.0.0 上架的 5 张图集（位于 [`docs/screenshots/`](screenshots/)，1600 × 1200 PNG，单张不超过 2 MB），本版界面布局未变，无需重新上传：

| 顺序 | 文件 | 内容说明 |
| --- | --- | --- |
| 1 | `01-overview.png` | 总览：音乐卡片与有声书卡片并排，附 2×2、4×4 缩减图和四条要点。 |
| 2 | `02-music.png` | 音乐卡片按键注解：14 个编号引线。 |
| 3 | `03-guide.png` | 尺寸与外观：2×2 / 2×4 / 4×4，三种封面样式，底色与圆角。 |
| 4 | `04-audiobook.png` | 有声书卡片按键注解。 |
| 5 | `05-config.png` | 连接与设置：三套媒体库、小爱音箱桥接 compose 要点、凭证加密。 |

应用图标：`public/icon.png`（240×240 PNG，随安装包附带 `icon.png`）。

---

## 四、更新日志（商店「版本更新说明」可直接复制）

2.1.0 重做了小爱音箱投放的音频流处理，并修复了自动连播的几个问题。

**音频流：原码透传为主，按需切片**

- 从头播放与切歌：直接把媒体库原文件透传给音箱，不转码、不切片，NAS 几乎零负担。
- 中途投放（本机播到一半点 MI 投到音箱）与单文件多章节有声书：才用 ffmpeg 按需截取所需片段。优先无损封装（`-c:a copy`，FLAC / MP3 源），封装失败自动改为 FLAC 无损重编，最后兜底 320k MP3。
- 桥接镜像已内置 ffmpeg，不需要额外安装。

**升级提示与兼容**

- 旧版桥接（2.0.0）不支持按需切片：在新版微应用里从播放位置中途投放会被拒绝，并提示升级桥接服务到 2.1.0；从头播放与切歌不受影响。
- 新版桥接缺少 ffmpeg（例如自行构建未安装）：中途投放会退化为从头播放，卡片上给出一行提示，不静默出错。
- 旧版微应用 + 新版桥接仍可正常使用。

**修复与体验**

- 修复小流在投流返回前已读完导致自动进入下一章 / 下一首卡住的问题。
- 修复有声书切片自动连播与跨章定位的起止时间计算。
- 卡片在播放或投放中切换媒体库时改为就地二次确认，避免误触停播。
- 切歌后歌词未就绪时显示「歌词加载中…」，不再残留上一首歌词。
- 投放期间使用静音宿主维持锁屏 / 通知栏媒体控制，回前台时强制同步播放位置。
- 播放失败提示按网络中断 / 数据损坏 / 加载中止分级给出原因与建议。
- 微应用与桥接版本号统一为 2.1.0，compose 镜像标签 `ghcr.io/lgcscu/zmusic-bridge:2.1.0`。

**桥接部署（可选）**

- 镜像 `ghcr.io/lgcscu/zmusic-bridge:2.1.0`（amd64 / arm64），已内置 ffmpeg。
- compose 只需把镜像标签改为 `2.1.0`，其余配置与 2.0.0 相同；`bridge/docker-compose.yml` 与 `bridge/nas-compose.yml` 已同步更新。

**2.1.0 修订（同版本覆盖，2027-01-02 下午）**

- 配置分层：三套媒体库地址与凭据、小爱音箱桥接设置统一保存在全局账户节点，同一账号的内网 / 外网入口与所有卡片共用；卡片节点只存外观与卡片偏好，旧配置自动迁移。
- 连接失败提示细化：按具体媒体库、地址与原因（证书不受信任、HTTP/HTTPS 协议错配、400 / 401 / 403 / 404）给出可操作建议。
- 音箱投放同步加固：所有写命令进串行队列（忙时合并最新期望），连续切歌、随便听听、切回本机与在途投放不再打架；卡片按桥接快照 `trackKey` 反向校准，过渡期显示音箱实际曲目；快照 `revision` 按会话分区，新会话不被旧序号挡住。
- 播放渠道简化：默认本地播放，仅点 MI 图标切换渠道；MI 提示按当前渠道显示「音箱播放」（本机播放 / 音箱尚未播放）或「本地播放」（音箱播放中），旋转即音箱播放；播放、暂停、切歌、进度、音量等其他按键均不改变渠道。切换媒体库键提示只显示「切换媒体库」。投放失败不回退本机，会话结束 / 桥接断连等被动退出后，即使恢复连接也不自动音箱播放，避免夜间自动出声。

---

## 五、商店表单填写建议

| 表单项 | 建议填写 |
| --- | --- |
| 应用名称 | 极音乐·有声书 |
| 应用标识 / MicroAppID | `lgcscu-zmusic`（必须与包内 `app.json` 一致） |
| 版本号 | `2.1.0` |
| 安装包 | `packages/lgcscu-zmusic-2.1.0.zip` |
| 应用分类 | 影音 |
| 开源仓库地址 | <https://github.com/lgcscu/sunpanel-zmusic> |
| 反馈方式 | GitHub Issues：<https://github.com/lgcscu/sunpanel-zmusic/issues> |
| 应用图集 | 沿用 v2.0.0 已上传图集（界面无变化） |
| 版本更新说明 | 复制本文第四节 |

---

## 六、安装包校验值

- 文件：`packages/lgcscu-zmusic-2.1.0.zip`
- 大小：311,740 字节
- SHA-256：`46a7439f64bf4a0ebc32b8c20481a6054ac675eb59199b6cf8cfb9657958e3ef`
- 包内文件：`app.json`、`icon.png`、`locales/en-US.json`、`locales/zh-CN.json`、`main.js`、`sun-panel-logo.png`

---

## 七、桥接服务与部署资料

- 镜像：`ghcr.io/lgcscu/zmusic-bridge:2.1.0`（同时提供 `latest` 与 `2.1` 标签）
- 架构：linux/amd64、linux/arm64
- 镜像内容：Node.js 22 + ffmpeg（仅用于中途投放 / 单文件多章节按需切片）
- 部署文档：[`bridge/README.md`](../bridge/README.md)
- 标准 compose：[`bridge/docker-compose.yml`](../bridge/docker-compose.yml)；NAS 图形 Compose：[`bridge/nas-compose.yml`](../bridge/nas-compose.yml)
- 默认端口：8099；数据卷：`/data`；容器以非 root 用户运行
- 能力接口：`GET /api/health` 返回 `features: ['session-v1','stream-v2','slice-ffmpeg']`（ffmpeg 不可用时不含 `slice-ffmpeg`）
- 新增环境变量：`ZMUSIC_SLICE_AUDIO=auto|copy|flac|mp3`（默认 `auto`）、`FFMPEG_PATH`（默认 `ffmpeg`）
- 自测：`cd bridge && npm test`（30 个自动化用例，30/30 通过）
- 极空间实测（2027-01-02，Z4Pro+）：按 `nas-compose.yml` 创建项目，镜像拉取、启动、健康检查均正常，`/api/health` 返回 `{"version":"2.1.0","features":["session-v1","stream-v2","slice-ffmpeg"]}`；实测发现 NAS 挂载目录属主为 root，需保留 `user: "0:0"`（compose 与 README 已更新）
