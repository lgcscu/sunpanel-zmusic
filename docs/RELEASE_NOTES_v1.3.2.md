# v1.3.2 发布与上架资料（中英文简介 / 更新日志 / 图集清单）

- 应用名称：极音乐（ZMusic）
- 应用标识（microAppId）：`lgcscu-zmusic`
- 版本号：`1.3.2`
- 开发者：`lgcscu`
- 安装包：`packages/lgcscu-zmusic-1.3.2.zip`
- 开源仓库：<https://github.com/lgcscu/sunpanel-zmusic>
- 反馈方式：GitHub Issues <https://github.com/lgcscu/sunpanel-zmusic/issues>
- 分类：影音 · 免费 · 不含内购

---

## 一、中文简介（商店表单可直接复制，142 字）

### 一句话简介（≤ 30 字）

在 Sun-Panel 上播放极音乐 / Navidrome 曲库，六种卡片与逐字歌词。

### 应用简介（完整版）

极音乐（zmusic）Sun-Panel 微应用，支持极音乐与 Navidrome 双媒体库自由切换。1×2 至 1×full 六种卡片，封面三种样式、点击封面标记红心、浏览器媒体控制、逐字渐变歌词；2×4 字号恒定、长句换行逐字点亮，小卡控件简约不挡红心。设置页显示版本并提示更新。

> 本项目为个人开发者基于 Sun-Panel V2 开发的第三方应用，非极空间官方应用。

---

## 二、英文简介（Store listing copy，239 characters）

### Short description（one line）

Play ZMusic and Navidrome on Sun-Panel with six widgets and per-character lyrics.

### Full description

zmusic for Sun-Panel: ZMusic & Navidrome dual-library support, six widget sizes, tap-to-star favorites, Media Session controls and per-character synced lyrics. 2x4 lyrics keep a fixed size; compact widgets keep controls clear of the heart.

> This is an independent third-party app for Sun-Panel V2 and is not an official ZSpace application.

---

## 三、更新日志（v1.3.2）

### 中文

- 新增：设置页左右分栏配置「媒体库 1 / 媒体库 2」，各自测试连接；选中其一保存后，卡片与音乐库均切换到所选媒体库，旧版单库配置自动迁移。
- 新增：设置页显示当前版本，静默检查 GitHub 最新 Release，发现新版本时提示可升级。
- 新增：歌词支持词级时间戳（增强 LRC / OpenSubsonic cue）与行结束时间，按字符逐个点亮。
- 优化：2×4 歌词字号固定，超长句换行后按第一行→第二行顺序逐字变色；填色按演唱时长推进，间奏不再拖慢。
- 优化：1×full 控件感应区只覆盖中间 2/3，左右各 1/6 可操作歌单与音乐库入口；2×4 / 2×2 控件条与红心完全分离；1×2 / 2×1 降级为三键简约控件。
- 优化：Navidrome 封面 ID 严格使用服务端返回值，歌曲缺字段时经 getAlbum 补全；封面尺寸三档、token 缓存 6 小时、地址失败自动回退，加载更快。
- 修复：各尺寸红心与控件 / logo 的点击冲突，2×4 字号忽大忽小与间奏填色过慢的问题。

### English (What's New)

- New: dual-library settings with side-by-side Library 1 / Library 2, independent connection tests, and one-click active selection shared by widgets and the library page; legacy single-library configs migrate automatically.
- New: version badge in settings and silent GitHub Release check with an optional update prompt.
- New: word-level lyrics (enhanced LRC / OpenSubsonic cues) and line end timestamps drive per-character highlighting.
- Improved: fixed 2×4 lyric font size; long lines wrap and fill sequentially without lighting both lines at once. Progress now follows estimated singing duration, so instrumental breaks no longer slow the fill.
- Improved: 1×full controls only sense the middle two-thirds; 2×4 / 2×2 controls and heart badges no longer overlap; 1×2 / 2×1 use a minimal three-button control pill.
- Improved: Navidrome cover IDs are used exactly as returned, with album cover fallback; three size tiers, 6-hour token reuse and address fallback make covers load faster.
- Fixed: heart/control/logo click conflicts on all sizes, inconsistent 2×4 font size and slow fill during instrumental breaks.

---

## 四、GitHub Release Notes（可直接粘贴）

### 极音乐 Sun-Panel 微应用 v1.3.2

**安装包下载：** `lgcscu-zmusic-1.3.2.zip`

#### 新增

- 双媒体库配置：媒体库 1 / 媒体库 2 左右分栏，各自测试连接，保存后选择其一生效。
- 设置页显示版本号，发现新版本时提示升级。
- 歌词支持词级时间戳，按字符逐个渐变点亮。

#### 优化与修复

- 2×4 歌词字号恒定，长句换行后逐字顺序变色；间奏段按演唱时长快速完成填色。
- 1×full 控件仅中间 2/3 感应；2×4 / 2×2 控件与红心分离；1×2 / 2×1 控件简约降级且红心可点。
- Navidrome 封面兼容与加载速度优化（coverArt 原样使用、专辑封面补全、尺寸档位与缓存优化）。
- 修复各尺寸控件与红心 / logo 的点击冲突。

#### 安装

1. 下载 `lgcscu-zmusic-1.3.2.zip`；
2. 在 Sun-Panel 微应用管理中导入该 zip（或在微应用商店更新）；
3. 添加「极音乐 · 正在播放」小部件，并在设置页填写媒体库 1 / 媒体库 2 的连接信息。

---

## 五、应用图集（商店上传位置清单）

图集位于 [`docs/screenshots/`](screenshots/)。若商店仅更新版本可沿用现有 4 张图集；建议后续重制一张包含「双媒体库设置页」与「逐字歌词」的展示图。

| 顺序 | 文件（本地路径） | 内容说明 |
| --- | --- | --- |
| 1 | `docs/screenshots/legacy/01-library.png` | 音乐库主页 |
| 2 | `docs/screenshots/legacy/02-widget.png` | 多尺寸正在播放卡片 |
| 3 | `docs/screenshots/legacy/03-config.png` | 连接配置页（v1.3.2 起为双栏媒体库布局） |
| 4 | `docs/screenshots/legacy/04-overview.png` | 应用核心功能总览 |

应用图标：`public/icon.png`（240×240 PNG，随安装包附带 `icon.png`）。

---

## 六、安装包校验（v1.3.2）

- 文件：`packages/lgcscu-zmusic-1.3.2.zip`
- 大小：108737 字节
- SHA-256：`9cf2a2d26d71f611ce13b2ef9458ed24557c8c3840faa92db3acf7311ef1f4ed`
- 待人工核验通过后上传 GitHub Release。
