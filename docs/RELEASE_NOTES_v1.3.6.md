# v1.3.6 微应用商店上架资料（中英文简介 / 图集 / 更新日志）

- 应用名称：极音乐·有声书（ZMusic · Audiobooks）
- 应用标识（microAppId）：`lgcscu-zmusic`
- 版本号：`1.3.6`
- 开发者：`lgcscu`
- 安装包：`packages/lgcscu-zmusic-1.3.6.zip`
- 开源仓库：<https://github.com/lgcscu/sunpanel-zmusic>
- 反馈方式：GitHub Issues <https://github.com/lgcscu/sunpanel-zmusic/issues>
- 分类：影音 · 免费 · 不含内购
- **定位：音乐 + 有声书微应用，不只是音乐**

> 核心卖点：一套卡片与乐库，既支持 **Subsonic 标准音乐收听**（媒体库 1 / 2），也支持 **Audiobookshelf 官方 API 听书**（媒体库 3），无需第三方网关。

---

## 一、中文简介（商店表单可直接复制）

### 一句话简介（≤ 30 字）

音乐 + 有声书，一套 Sun-Panel 微应用听歌也听书。

### 应用简介（完整版，247 字 ≤ 250 字）

极音乐·有声书是 Sun-Panel V2 的音乐 + 有声书微应用，不只是音乐。媒体库 1/2 遵循 Subsonic 标准，可自由接入极音乐、Navidrome 等兼容服务端；媒体库 3 直连 Audiobookshelf 官方 API，凭 API 密钥即可听书，无需第三方网关。六种卡片尺寸、三种封面：音乐侧有逐字渐变歌词、红心与媒体控制；听书侧有章节清单、±15 秒跳转、按章节定时、进度续播与书签收藏，乐库页含继续收听、全部书籍、系列书籍、收藏与搜索。内外网地址均保留，密钥加密存储。

> 本项目为个人开发者基于 Sun-Panel V2 开发的第三方应用，非极空间官方应用。

---

## 二、英文简介（Store listing copy）

### Short description（one line）

Music + audiobooks for Sun-Panel V2: Subsonic libraries and native Audiobookshelf API.

### Full description（≤ 250 characters）

zmusic for Sun-Panel V2: music + audiobooks in one app. Libraries 1/2 speak Subsonic (ZMusic, Navidrome, compatible servers); Library 3 uses Audiobookshelf native API via token. Six widgets, synced lyrics, chapters, ±15s seek, progress, bookmarks.

> This is an independent third-party app for Sun-Panel V2 and is not an official ZSpace application.

---

## 三、应用图集（本次商店上传使用，按顺序）

位于 [`docs/screenshots/`](screenshots/)，均为 **1600×1200（4:3，推荐尺寸不变）PNG、单张不超过 2 MB**，由 v1.3.6 测试页真实界面截取后排版生成。共 5 张（商店图集上限 5 张），功能特色逐项介绍清楚即是价值；原第 6 张「接入与安全」要点已并入第 5 张。

| 顺序 | 文件 | 内容说明 |
| --- | --- | --- |
| 1 | `01-overview.png` | 主视觉「不只是音乐，音乐 + 有声书，一套搞定」：左右对照 Subsonic 音乐卡片与 Audiobookshelf 听书卡片，底部列出三套媒体库、同源界面与密钥加密。 |
| 2 | `02-music.png` | 音乐收听：六种真机尺寸卡片、逐字渐变歌词、三种封面样式、红心 / Media Session / 定时停止、外观与音量设置。 |
| 3 | `03-audiobook.png` | 有声书：章节清单替代歌词、当前章节点亮居中、枣红通用封面、±15 秒跳转、按章节定时与断点续播，以及继续收听 / 全部书籍 / 系列书籍 / 收藏 / 搜索乐库页。 |
| 4 | `04-features.png` | 六项功能特色：一套界面两类内容、无需第三方网关、听书断点续播、桌面随手可播、按内容换控件、内外网都能听。 |
| 5 | `05-config.png` | 连接设置与接入安全：媒体库 1/2 为 Subsonic 标准库，媒体库 3 为 Audiobookshelf 专用（API 密钥独占整行）；内网 + 外网 HTTPS 双地址保留，内网 JSON 后端透传、外网 ?token= 直连，凭证加密还原与私有数据节点。 |

应用图标：`public/icon.png`（240×240 PNG，随安装包附带 `icon.png`）。

> `01-library.png`、`02-widget.png`、`03-config.png`、`04-overview.png` 为 v1.3.1 / v1.3.2 历史图集，保留供旧版发布说明引用，**本次上架不要选这四张**。

---

## 四、商店表单填写建议

| 表单项 | 建议填写 |
| --- | --- |
| 应用名称 | 极音乐·有声书 |
| 应用标识 / MicroAppID | `lgcscu-zmusic`（必须与包内 `app.json` 一致） |
| 版本号 | `1.3.6` |
| 所属分类 | 影音 |
| 收费方式 | 免费 |
| 三方内购 | 不含 |
| 开源仓库地址 | <https://github.com/lgcscu/sunpanel-zmusic> |
| 反馈方式 | GitHub Issues：<https://github.com/lgcscu/sunpanel-zmusic/issues> |
| 应用图标 | `public/icon.png` |
| 中文简介 | 见第一节「应用简介」 |
| 英文简介 | 见第二节「Full description」 |
| 应用图集 | 见第三节 5 张，顺序保持一致 |
| 安装包 | `packages/lgcscu-zmusic-1.3.6.zip` |

---

## 五、更新日志（v1.3.6 摘要）

- 新增：Audiobookshelf 官方 API 直连（媒体库 3），章节清单、±15 秒跳转、按章节定时、进度续播、书签收藏、系列书籍与听书乐库标签。
- 新增：凭证加密存储，密码 / API 密钥保存后加密、运行时自动还原，兼容旧明文配置。
- 恢复：内网服务地址与外网 HTTPS 播放地址同时保留，媒体库 3 增加独占整行的 API 密钥输入。
- 优化：2×2 控件不再溢出卡片、章节标题垂直居中、1×full 歌词区左对齐控件并居中显示当前章节、品牌图标尺寸统一。
- 说明：媒体库 1 / 2 为 Subsonic 兼容标准媒体库（可自由选择服务端，重点匹配极音乐与 Navidrome）；媒体库 3 为 Audiobookshelf 专用，无需填写 API 密钥的库会显示提示。

完整更新日志见 [`../CHANGELOG.md`](../CHANGELOG.md)，Audiobookshelf 接入细节见 [`AUDIOBOOKSHELF.md`](AUDIOBOOKSHELF.md)。
