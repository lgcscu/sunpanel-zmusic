# v1.3.1 发布与上架资料（中英文简介 / 更新日志 / 图集清单）

- 应用名称：极音乐（ZMusic）
- 应用标识（microAppId）：`lgcscu-zmusic`
- 版本号：`1.3.1`
- 开发者：`lgcscu`
- 安装包：`packages/lgcscu-zmusic-1.3.1.zip`
- 开源仓库：<https://github.com/lgcscu/sunpanel-zmusic>
- 反馈方式：GitHub Issues <https://github.com/lgcscu/sunpanel-zmusic/issues>
- 分类：影音 · 免费 · 不含内购

---

## 一、中文简介（商店表单可直接复制）

### 一句话简介（建议 ≤ 30 字）

在 Sun-Panel V2 面板上浏览并播放极空间 NAS 中的极音乐曲库，多尺寸播放卡片与同步歌词。

### 应用简介（完整版，186 字 ≤ 250 字）

极音乐（zmusic）是 Sun-Panel 的极空间音乐播放器微应用。支持 1×2、2×1、2×2、2×4、4×4 与 1×full 多尺寸卡片，封面可选方形、黑胶与纯黑胶唱片；点击封面即可为当前歌曲标记或取消红心；播放时同步浏览器媒体控制与系统媒体信息。内置歌单、专辑、歌手、收藏、随机播放、逐行歌词与深浅主题，支持 Subsonic/OpenSubsonic 服务。

> 本项目为个人开发者基于 Sun-Panel V2 开发的第三方应用，非极空间官方应用。

---

## 二、英文简介（Store listing copy）

### Short description（one line）

Browse and play your ZSpace ZMusic library on Sun-Panel V2 with multi-size now-playing widgets and synced lyrics.

### Full description（241 characters ≤ 250）

zmusic is a ZSpace music player micro-app for Sun-Panel. It offers 1×2, 2×1, 2×2, 2×4, 4×4 and 1×full widgets with square/vinyl/disc covers, tap-to-star favorites, synced lyrics, playlists, albums, artists and browser Media Session controls.

> This is an independent third-party app for Sun-Panel V2 and is not an official ZSpace application.

---

## 三、更新日志（v1.3.1）

### 中文

- 新增：点击任意卡片封面即可切换当前歌曲红心（Subsonic `star` / `unstar`），封面右下角心形变红、弹出提示并同步播放队列与收藏状态。
- 新增：接入 Media Session API，Chrome 工具栏媒体按钮、系统媒体键与锁屏控件可显示歌曲信息并控制播放 / 暂停 / 切歌 / 进度。
- 按 Sun-Panel 实测卡片尺寸重做六种尺寸排版：修正 1×2 / 2×1 封面裁切；2×2 封面放大、歌名与歌手合并一行；2×4 歌词字号加大并靠下显示；4×4 右侧歌名居中、歌词保证 16 字一行；1×full 歌曲信息与歌词完整居中显示。
- 2×1 歌名支持换行完整显示、歌手名称右对齐；纯黑胶碟片中心改为极音乐 logo 圆形裁切填充；右上角打开极音乐按钮去掉圆形底圈，仅保留 logo 形状。
- 修复 2×4 / 4×4 长句歌词被拆成两行并同时渲染进度渐变的问题；歌词字号适配仅按当前显示的两行计算，避免个别超长句拖小整首歌词字号。
- 版本号升级至 1.3.1。

### English (What's New)

- New: tap the artwork on any widget to star / unstar the current song via Subsonic `star` / `unstar`; the heart badge turns red with a toast and stays in sync with the play queue.
- New: Media Session API integration — Chrome toolbar media button, hardware media keys and lock-screen controls now show track info and handle play / pause / next / previous / seek.
- Rebuilt all six widget layouts for real Sun-Panel card sizes: fixed cropped covers on 1×2 / 2×1; larger cover and single-line title + artist on 2×2; larger lyrics anchored lower on 2×4; centered title and 16-character lyric lines on 4×4; centered, fully visible metadata and ticker on 1×full.
- 2×1 titles now wrap to show the full name with right-aligned artist; the pure vinyl disc center now uses a circular-cropped ZMusic logo; the open-app button uses the logo shape without a circular backdrop.
- Fixed long lyric lines on 2×4 / 4×4 being split into two lines with duplicated progress fill; lyric fitting now measures only the visible lines so one extra-long line no longer shrinks the whole song.
- Version bumped to 1.3.1.

---

## 四、GitHub Release Notes（可直接粘贴）

### 极音乐 Sun-Panel 微应用 v1.3.1

**安装包下载：** `lgcscu-zmusic-1.3.1.zip`

#### 新增

- 点击任意卡片封面切换当前歌曲红心（极音乐 Subsonic `star` / `unstar`），心形状态与播放队列同步。
- 接入 Media Session API：Chrome 媒体控制中心、系统媒体键与锁屏控件支持歌曲信息显示与播放控制。

#### 优化与修复

- 按 Sun-Panel 实测卡片尺寸重做 1×2 / 2×1 / 2×2 / 2×4 / 4×4 / 1×full 六种布局，修复封面裁切、信息与歌词显示不全的问题。
- 2×1 歌名允许换行完整显示、歌手右对齐；2×4 歌词字号加大并靠下显示；4×4 右侧歌名居中、歌词保证 16 字一行；1×full 信息与歌词居中完整显示。
- 修复 2×4 / 4×4 长句歌词被拆成两句并同时渲染变色的问题。
- 纯黑胶碟片中心改为极音乐 logo 圆形裁切填充；右上角打开按钮去掉外圈圆底，仅保留 logo 形状。

#### 安装

1. 下载 `lgcscu-zmusic-1.3.1.zip`；
2. 在 Sun-Panel 微应用管理中导入该 zip（或在微应用商店更新）；
3. 添加「极音乐 · 正在播放」小部件，或在配置页填写极音乐媒体库服务地址与账号密码。

---

## 五、应用图集（商店上传位置清单）

图集位于 [`docs/screenshots/`](screenshots/)，共 4 张，均为 **1600×1200（4:3）PNG**、单张小于 2 MB，可直接按顺序上传：

| 顺序 | 文件（本地路径） | 大小 | 内容说明 |
| --- | --- | --- | --- |
| 1 | `docs/screenshots/legacy/01-library.png` | 484 KB | 音乐库主页、去外框专辑卡片、播放模式与定时停止菜单 |
| 2 | `docs/screenshots/legacy/02-widget.png` | 965 KB | 多尺寸正在播放卡片、三种封面样式、7 项悬停控件、唱针曲目清单与渐变色歌词 |
| 3 | `docs/screenshots/legacy/03-config.png` | 614 KB | 连接配置页、封面与歌词选项、透明壁纸主题可读性 |
| 4 | `docs/screenshots/legacy/04-overview.png` | 477 KB | 应用核心功能总览 |

应用图标：`public/icon.png`（240×240 PNG，已随安装包附带 `icon.png`）。

上传建议：4 张图集是应用级素材，长期复用；若本次仅更新版本，商店后台的图集可保持不变，只上传新安装包并粘贴第三节「更新日志」。

---

## 六、安装包校验（v1.3.1）

- 文件：`packages/lgcscu-zmusic-1.3.1.zip`
- 大小：103924 字节
- SHA-256：`14a7e41bb4d5bf4eb4342f462c4c9fa450535ae4098a55f1d974862d90540ae3`
- GitHub Release 附件与本地文件校验值一致。
