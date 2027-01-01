# Audiobookshelf 官方 API 接入说明

> 更新：2026-12-31 · 对应版本：v2.0.0（接入说明自 v1.3.5 起）
> 结论：**已实现官方 API 直连**。媒体库 3 选择 Audiobookshelf 后填「内网服务地址 + 外网 https 播放地址（可选）+ API 密钥」即可，不需要第三方 Subsonic 兼容网关。
> 实测环境：Audiobookshelf 官方 API 默认端口 **13378**（容器自定义端口时以实际为准），使用用户 API Token 调用 `/api/me` 返回当前用户与权限，媒体库包含书籍库与播客库。

## 一、连通性实测（真实 HTTP 请求，非 mock）

| 请求 | 结果 |
| --- | --- |
| `GET /ping` | 200 `{"success":true}` |
| `GET /api/me`（Bearer） | 200，含 `mediaProgress`、`bookmarks` |
| `GET /api/libraries`（Bearer） | 200，多个媒体库 |
| `GET /api/libraries/:id/items?limit=2&minified=1` | 200，数百本图书；`media.metadata` 含 title / authorName / narratorName |
| `GET /api/items/:id?expanded=1` | 200，`media.chapters[]` 与 `media.tracks[]` 一一对应（数百条） |
| `GET /api/items/:id/cover?width=400` | 200 `image/webp` |
| `GET /api/items/:id/file/:ino` + Range | 206 `audio/mp4`，支持拖动进度 |
| `GET /api/me/progress/:id` | 200，含 `currentTime`（整本书绝对秒数） |
| `GET /api/me/items-in-progress` / `/api/me/bookmarks` | 200 |
| `GET /api/libraries/:id/series` / `personalized` | 200 |
| `GET /rest/ping.view?...`（Subsonic） | **404** `Cannot GET /rest/ping.view` |
| `GET /api/me` 无 Bearer / 无效 Bearer | **401 Unauthorized** |
| `OPTIONS /api/items/:id/cover`（预检） | **401**，服务端未开放 CORS |

**回答最初的两个问题：**

1. 有 API 密钥确实能连通，但**必须做官方 API 适配层**——服务端没有 Subsonic 端点，且未开放 CORS，直接 fetch 会被预检拦截。现已在 v1.3.5 实现。
2. 需要 API 密钥：`Authorization: Bearer <token>`；GET 也支持 `?token=` 查询参数（官方文档明确说明），封面与音频因此可由 `<img>` / `<audio>` 直连，不触发预检。

## 二、实现方案

### 认证与网络分层
- JSON API 走 Sun-Panel 的 `api.network.request` 后端透传，带 `Authorization: Bearer` 与可选 JSON `body`（`request.body` 为字符串）。
- 二进制资源（封面 / 章节音频）走 `?token=` 查询参数，由浏览器直接加载；音频端点支持 Range。
- 配置结构新增 `type: 'subsonic' | 'audiobookshelf'` 与 `token` 字段；旧配置若填过账号密码会自动保持 Subsonic，不会被误判。

### 媒体库类型与连接设置项

| 媒体库 | 类型 | 可否自由选择服务端 |
| --- | --- | --- |
| 1 / 2 | Subsonic 兼容标准媒体库 | **可以**。任何 Subsonic / OpenSubsonic 服务端均可，重点匹配了极音乐（8025）与 Navidrome（4533），默认端口与图标只是建议值。 |
| 3 | Audiobookshelf 专用 | **否**。官方 `/api` REST + Bearer Token，不实现 Subsonic 协议，不能填 Subsonic 网关地址。 |

三个库都保留**内网服务地址**与**外网 https 播放地址**两个输入框，同时保存、互不覆盖：JSON 接口固定用内网地址（后端可达），封面与音频优先用外网地址（浏览器可达，留空则回退内网地址）。认证方式不同：媒体库 1 / 2 用账号密码（Subsonic token），媒体库 3 用独占整行的 API 密钥。所有密码与 API 密钥保存时加密存储（`src/lib/secret-store.js`，AES-GCM 优先、普通 http 回退流加密），运行时自动还原，旧明文配置兼容且下次保存自动升级。

### 使用的端点（见 `src/lib/audiobookshelf.js`）

| 能力 | 端点 |
| --- | --- |
| 测试连接 | `GET /api/me` |
| 媒体库 / 书籍列表 | `GET /api/libraries`、`GET /api/libraries/:id/items` |
| 书籍详情（章节 / 音轨） | `GET /api/items/:id?expanded=1` |
| 继续收听 / 系统书架 | `GET /api/me/items-in-progress`、`/api/libraries/:id/personalized` |
| 系列书籍 / 收藏 | `GET /api/libraries/:id/series`、`GET /api/me/bookmarks` |
| 封面 / 音频 | `GET /api/items/:id/cover`、`GET /api/items/:id/file/:ino` |
| 进度上报 | `PATCH /api/me/progress/:id`（`{currentTime, duration}`，每 15 秒节流） |
| 收藏（红心） | `POST /api/me/item/:id/bookmark`、`DELETE /api/me/item/:id/bookmark/:time`、`GET /api/me/bookmarks/:id` |

### 数据映射
`media.chapters[]`（`start` / `end` / `title`，整本书绝对秒数）与 `media.tracks[]`（`contentUrl` / `ino` / `startOffset`）一一对应，因此**一节 = 播放器队列里的一首「歌」**：现有队列、曲目清单、上一首/下一首、按曲目数定时、Media Session 全部复用，定时任务单位自然变成「节」。

打开书籍时按 `GET /api/me/progress/:id` 的 `currentTime` 定位到对应章节并设置章节内偏移，实现续播。

## 三、卡片与乐库的显示项调整

| 位置 | 音乐库 | Audiobookshelf |
| --- | --- | --- |
| 封面 | 专辑封面 | 书籍封面；无封面时用**枣红纯色 + 书名文字**通用封面（黑胶碟片模式不受影响，仍显示当前库图标） |
| 歌名区 | 歌名 / 歌手 / 专辑 | 书名 / 作者 / 演播者 |
| 歌词区 | LRC 逐字歌词 | 章节清单；2×4 三行窗口、4×4 滚动区、1×full 单行带，当前章节始终居中并加粗点亮（2×2 控件按卡片宽度收敛） |
| 控件 | 7 键 | 隐藏「随便听听」「播放模式」，剩 5 键补位居中；前进/后退**各 15 秒**（跨章节自动切换音频并定位） |
| 曲目清单 | 专辑/歌单曲目 | 章节清单 |
| 红心 | `star` / `unstar` | 当前章节「收藏」= 创建/删除 ABS 书签 |
| 定时 | 播完 N 首 / 播完当前歌曲 | 播完 N 节 / 播完当前章节 |
| 乐库标签 | 最近添加 / 专辑 / 歌手 / 歌单 / 搜索 | 继续收听 / 全部书籍 / 系列书籍 / 收藏 / 搜索 |
| 播放栏 | 随便听听 + 播放模式 | 隐藏两者，显示书名 + 章节 · 作者 · 演播者 |

## 四、验证方式

- 真实服务连通性：由第一节的 HTTP 探测验证（`/ping`、`/api/me`、媒体库、书籍详情、封面、Range 音频、进度与书签端点）。
- 微应用端：书籍列表 / 系列 / 收藏 / 搜索、章节播放与跨章、±15–90 秒快进快退、进度拖动与上报、书签收藏均在 v2.0.0 人工回归中逐项验证通过。
- 桥接端：会话引擎（投放、连播、暂停恢复、切章、定时、重启恢复）由 `bridge/test/session.test.js` 等自动化用例与 `npm run soak` 长跑覆盖。

## 五、已知限制

- ABS 官方 API 没有 `favorite` 端点，「收藏」映射为**音频书签**（在当前播放位置创建/删除书签）；红心点亮表示该章节内存在书签。
- 只处理 `mediaType: 'book'` 的库；播客库（podcast）暂不接入。
- 系列书籍按 series.books 去重后展示书籍卡片，副标题带系列名；不提供系列层级页面。
- 进度上报依赖 Sun-Panel 页面保持打开；离开页面后不会继续同步。
- 三库共用同一套卡片外观配置；纯黑胶碟片中心图标跟随当前启用媒体库（lib3 = Audiobookshelf 图标）。

## 六、参考

- Audiobookshelf API 参考：<https://api.audiobookshelf.org/>
- 官方仓库 `server/controllers/MeController.js`（进度 / 书签路由）
- 官方文档：<https://www.audiobookshelf.org/docs>
- Subsonic API 规范：<https://www.subsonic.org/pages/api.jsp>
