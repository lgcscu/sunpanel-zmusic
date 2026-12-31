# v1.3.8 微应用商店上架资料（中英文简介 / 图集 / 更新日志）

- 应用名称：极音乐·有声书（ZMusic · Audiobooks）
- 应用标识（microAppId）：`lgcscu-zmusic`
- 版本号：`1.3.8`
- 更新日期：2026-12-25
- 开发者：`lgcscu`
- 安装包：`packages/lgcscu-zmusic-1.3.8.zip`
- 开源仓库：<https://github.com/lgcscu/sunpanel-zmusic>
- 反馈方式：GitHub Issues <https://github.com/lgcscu/sunpanel-zmusic/issues>
- 分类：影音 · 免费 · 不含内购
- **定位：音乐 + 有声书，不只是音乐**

> 核心卖点：一套卡片与乐库，既支持 **Subsonic 标准音乐收听**（媒体库 1 / 2），也支持 **Audiobookshelf 官方 API 听书**（媒体库 3），且**多张卡片可各自绑定不同媒体库与外观**，同时仅一路播放。

---

## 一、中文简介（商店表单可直接复制）

### 一句话简介（≤ 30 字）

音乐 + 有声书，每张卡片独立配置媒体库与外观。

### 应用简介（≤ 250 字）

极音乐·有声书是 Sun-Panel V2 音乐 + 有声书微应用。媒体库 1/2 遵循 Subsonic 标准，可接入极音乐、Navidrome 等；媒体库 3 直连 Audiobookshelf 官方 API，按书籍逻辑续播、显示章节进度与书签并回传进度。多张卡片可独立配置媒体库与外观，同时仅一路播放。六种卡片尺寸、逐字歌词、分页批量确认、歌单管理、官方搜索与 ±15 秒跳转，内外网双地址、凭证加密存储。

> 本项目为个人开发者基于 Sun-Panel V2 开发的第三方应用，非极空间官方应用。

---

## 二、英文简介（Store listing copy）

### Short description（one line）

Music + audiobooks for Sun-Panel V2 with per-card independent libraries.

### Full description（≤ 250 characters）

ZMusic · Audiobooks for Sun-Panel V2: Subsonic music + native Audiobookshelf API with chapter progress, bookmarks and resume. Per-card independent libraries and styles (single audio output), synced lyrics, paginated batches, playlists, ±15s seek.

> This is an independent third-party app for Sun-Panel V2 and is not an official ZSpace application.

---

## 三、应用图集（沿用已上传的 5 张，按顺序）

位于 [`docs/screenshots/`](screenshots/)，**仅 5 张**（商店图集上限），均为 1600 × 1200（4:3）PNG、单张不超过 2 MB：

| 顺序 | 文件 | 内容说明 |
| --- | --- | --- |
| 1 | `01-overview.png` | 主视觉：音乐 + 有声书双形态对照与三套媒体库 |
| 2 | `02-music.png` | 六种卡片尺寸、三种封面样式、逐字歌词与曲目清单分页 |
| 3 | `03-guide.png` | 分页勾选与批量确认、歌单管理与当前页筛选 |
| 4 | `04-audiobook.png` | 有声书章节、断点续播、书签与 ±15 秒跳转 |
| 5 | `05-config.png` | 连接设置、外观实时预览与凭证加密 |

应用图标：`public/icon.png`（240×240 PNG，随安装包附带 `icon.png`）。

> 历史图集已归档至 `docs/screenshots/legacy/`，**本次勿选**。

---

## 四、商店表单填写建议

| 表单项 | 建议填写 |
| --- | --- |
| 应用名称 | 极音乐·有声书 |
| 应用标识 / MicroAppID | `lgcscu-zmusic`（必须与包内 `app.json` 一致） |
| 版本号 | `1.3.8` |
| 所属分类 | 影音 |
| 收费方式 | 免费 |
| 三方内购 | 不含 |
| 开源仓库地址 | <https://github.com/lgcscu/sunpanel-zmusic> |
| 反馈方式 | GitHub Issues：<https://github.com/lgcscu/sunpanel-zmusic/issues> |
| 应用图标 | `public/icon.png` |
| 中文简介 | 见第一节「应用简介」 |
| 英文简介 | 见第二节「Full description」 |
| 应用图集 | 见第三节 5 张，顺序保持一致（可沿用 v1.3.7 图集） |
| 安装包 | `packages/lgcscu-zmusic-1.3.8.zip` |

---

## 五、更新说明（v1.3.8 修订版，商店表单可直接复制）

> 版本号仍为 `1.3.8`，本说明如实覆盖初版 v1.3.8 与同版本修订的全部改动。

**v1.3.8 更新说明（修订）**

新增：
1. 多卡片独立配置：设置按 `widgetId` 分片保存，每张卡片可独立选择媒体库槽位、连接地址、外观与图标，互不覆盖；播放仍共享单路音频，不会同时出声。
2. 卡片独立槽位视图：未播放的卡片各自显示所属媒体库最近内容（有声书显示「正在收听」的最近书籍），切换其他卡片不再连带变化。
3. Audiobookshelf 官方搜索：按书籍、作者、系列、标签分组返回真实结果。
4. 播放错误可视化提示：卡片与乐库页显示可关闭的错误条，写明具体格式、失败原因与处理建议。

优化：
1. Audiobookshelf 完全按书籍逻辑交互：书籍详情、章序/章节名/时长/书签与进度，「继续收听 · 第 N 章」「从头播放」，进度回传更可靠；「继续收听」过滤已听完书籍，卡片默认显示正在收听的书籍，点播放即续播。
2. 不支持格式提示更正：Chrome/Edge 等浏览器原生 `<audio>` 无对应解码器，且微应用受 Sun-Panel 规范限制不能调用 fetch/XMLHttpRequest 加载 ABS 的 HLS 转码分片；建议转为 MP3/M4A/M4B 或改用 ABS 官方网页端。

修复：
1. 修复 Audiobookshelf 单文件多章节（m4b 整本书）有声书无法播放/续播：按章节时间轴定位、无缝切章、±15 秒跳转与绝对进度回传。
2. 修复封面激活刷新问题：服务端补封面后，所有同库卡片与旧快照按槽位配置自动补全并持久化，不再只有当前播放卡片显示封面。
3. 修复多卡片设置互相覆盖、切换卡片连带变化，以及点击 WMA/ASF 有声书无提示的问题。

完整更新日志见 [`../CHANGELOG.md`](../CHANGELOG.md)，Audiobookshelf 接入细节见 [`AUDIOBOOKSHELF.md`](AUDIOBOOKSHELF.md)。
