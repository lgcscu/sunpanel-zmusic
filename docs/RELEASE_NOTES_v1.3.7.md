# v1.3.7 微应用商店上架资料（中英文简介 / 图集 / 更新日志）

- 应用名称：极音乐·有声书（ZMusic · Audiobooks）
- 应用标识（microAppId）：`lgcscu-zmusic`
- 版本号：`1.3.7`
- 更新日期：2026-12-24
- 开发者：`lgcscu`
- 安装包：`packages/lgcscu-zmusic-1.3.7.zip`
- 开源仓库：<https://github.com/lgcscu/sunpanel-zmusic>
- 反馈方式：GitHub Issues <https://github.com/lgcscu/sunpanel-zmusic/issues>
- 分类：影音 · 免费 · 不含内购
- **定位：音乐 + 有声书，不只是音乐**

> 核心卖点：一套卡片与乐库，既支持 **Subsonic 标准音乐收听**（媒体库 1 / 2），也支持 **Audiobookshelf 官方 API 听书**（媒体库 3），无需第三方网关；乐库交互补齐歌单完整管理、长列表分页与批量操作确认。

---

## 一、中文简介（商店表单可直接复制）

### 一句话简介（≤ 30 字）

音乐 + 有声书，一套 Sun-Panel 微应用听歌也听书。

### 应用简介（230 字 ≤ 250 字）

极音乐·有声书是 Sun-Panel V2 音乐 + 有声书微应用。媒体库 1/2 遵循 Subsonic 标准，可接入极音乐、Navidrome 等；媒体库 3 直连 Audiobookshelf 官方 API 听书，无需第三方网关。六种卡片尺寸、三种封面样式实时预览，同步逐字歌词、曲目清单分页、红心与媒体控制；乐库页支持当前页筛选、长列表分页与跨页勾选、批量确认、歌单完整管理。听书支持章节、断点续播、书签与 ±15 秒跳转。内外网双地址，凭证加密存储。

> 本项目为个人开发者基于 Sun-Panel V2 开发的第三方应用，非极空间官方应用。

---

## 二、英文简介（Store listing copy）

### Short description（one line）

Music + audiobooks for Sun-Panel V2: Subsonic libraries and native Audiobookshelf API.

### Full description（245 characters ≤ 250）

ZMusic · Audiobooks for Sun-Panel V2: Subsonic music (ZMusic, Navidrome) + native Audiobookshelf API in one app. Six widgets, 3 cover styles, synced lyrics, paginated lists with batch confirm, playlist management, chapters, bookmarks, ±15s seek.

> This is an independent third-party app for Sun-Panel V2 and is not an official ZSpace application.

---

## 三、应用图集（本次商店上传使用，共 5 张，按顺序）

位于 [`docs/screenshots/`](screenshots/)，**仅 5 张**（商店图集上限），均为 **1600 × 1200（4:3，推荐尺寸）PNG、单张 441–570 KB（均不超过 2 MB）**，由 v1.3.7 真实界面截取后排版生成，覆盖现有功能特点与操作使用要点。

| 顺序 | 文件 | 内容说明 |
| --- | --- | --- |
| 1 | `01-overview.png` | 主视觉「不只是音乐，音乐 + 有声书，一套搞定」：左右对照 Subsonic 音乐卡片与 Audiobookshelf 听书卡片，底部列出三套媒体库、同源界面与凭证加密。 |
| 2 | `02-music.png` | 音乐收听：六种真机尺寸卡片、三种封面样式（设置页实时预览与 logo 兜底）、逐字渐变歌词、曲目清单分页、点击封面红心 / Media Session / 定时停止。 |
| 3 | `03-guide.png` | 操作使用要点：歌曲清单分页与跨页勾选、加入 / 取消与批量二次确认、歌单新建 / 编辑 / 删除；最近添加 / 所有专辑 / 歌手 / 歌单页「当前页筛选」命中统计与清除筛选。 |
| 4 | `04-audiobook.png` | 有声书：官方 API 直连，章节清单替代歌词、当前章节点亮居中、枣红通用封面、±15 秒跳转、按章节定时、断点续播与书签收藏，以及继续收听 / 有声书库 / 系列 / 收藏 / 搜索。 |
| 5 | `05-config.png` | 连接设置与接入安全：媒体库 1/2 为 Subsonic 标准库，媒体库 3 为 Audiobookshelf 专用（API 密钥独占整行）；卡片外观实时预览（封面样式 / 底色 / 不透明度 / 圆角 / 图标）、内外网双地址与凭证加密私有节点。 |

应用图标：`public/icon.png`（240×240 PNG，随安装包附带 `icon.png`）。

> 历史图集（v1.3.1 / v1.3.2 / v1.3.6）已归档至 `docs/screenshots/legacy/`，**本次上架不要选**。

---

## 四、商店表单填写建议

| 表单项 | 建议填写 |
| --- | --- |
| 应用名称 | 极音乐·有声书 |
| 应用标识 / MicroAppID | `lgcscu-zmusic`（必须与包内 `app.json` 一致） |
| 版本号 | `1.3.7` |
| 所属分类 | 影音 |
| 收费方式 | 免费 |
| 三方内购 | 不含 |
| 开源仓库地址 | <https://github.com/lgcscu/sunpanel-zmusic> |
| 反馈方式 | GitHub Issues：<https://github.com/lgcscu/sunpanel-zmusic/issues> |
| 应用图标 | `public/icon.png` |
| 中文简介 | 见第一节「应用简介」（230 字） |
| 英文简介 | 见第二节「Full description」（245 字符） |
| 应用图集 | 见第三节 5 张，顺序保持一致 |
| 安装包 | `packages/lgcscu-zmusic-1.3.7.zip` |

---

## 五、更新日志（v1.3.7 摘要）

- 新增：Subsonic 官方歌单写接口（创建 / 修改 / 删除）与全站「加入歌单」弹窗，支持加入已有歌单或新建歌单，也支持「仅加入队列」。
- 新增：所有显示歌曲清单的页面增加分页、数量统计与跨页勾选；「最近添加 / 所有专辑 / 歌手 / 歌单」右侧搜索改为当前页筛选（命中 N / 共 M + 清除筛选），「搜索」页仍保持全局 `search3`。
- 新增：统一「加入队列 / 已加入，再点取消加入」与全选 / 批量操作二次确认，确认弹窗写明准确数量；卡片曲目清单按尺寸分页（1×2、1×full 3 首/页；2×1 6 首/页；2×2、2×4 5 首/页；4×4 11 首/页）。
- 新增：设置页封面样式实时预览，随「方形专辑封面 / 黑胶唱片 / 纯黑胶碟片」切换；歌曲封面缺失或加载失败统一以当前音乐库 logo 兜底，主页面封面支持主备地址回退。
- 精简：设置页移除「点击卡片打开音乐库」勾选项，点击卡片右上角品牌图标即可打开音乐库。
- 说明：Audiobookshelf 卡片与设置页保持不变；媒体库 1 / 2 为 Subsonic 兼容标准媒体库，媒体库 3 为 Audiobookshelf 专用。

完整更新日志见 [`../CHANGELOG.md`](../CHANGELOG.md)，Audiobookshelf 接入细节见 [`AUDIOBOOKSHELF.md`](AUDIOBOOKSHELF.md)。
