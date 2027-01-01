# v2.0.0 微应用商店上架资料（中英文简介 / 图集 / 更新日志）

- 应用名称：极音乐·有声书（ZMusic · Audiobooks）
- 应用标识（microAppId）：`lgcscu-zmusic`
- 版本号：`2.0.0`
- 更新日期：2027-01-01（同版本覆盖更新，2026-12-31 首次发布）
- 开发者：`lgcscu`
- 安装包：`packages/lgcscu-zmusic-2.0.0.zip`
- 开源仓库：<https://github.com/lgcscu/sunpanel-zmusic>
- 反馈方式：GitHub Issues <https://github.com/lgcscu/sunpanel-zmusic/issues>
- 分类：影音 · 免费 · 不含内购

---

## 一、中文简介（商店表单可直接复制）

### 一句话简介（≤ 30 字）

音乐 + 有声书，一套界面都能播。

### 应用简介（≤ 250 字）

极音乐·有声书是 Sun-Panel V2微应用，一套界面同时播放音乐和有声书。媒体库 1 / 2 接 Subsonic 兼容服务（极音乐、Navidrome 等），媒体库 3 直连 Audiobookshelf 官方 API。卡片有 2×2、2×4、4×4 三种尺寸，方形封面、黑胶、纯黑胶三种样式，带常显进度条、单行歌词、曲目与章节清单、定时停止。可选的小爱音箱投放，把声音送到小米音箱。本版针对手机等触屏浏览器重做了卡片交互，凭证加密保存在当前账号的私有节点。

> 本项目为个人开发者基于 Sun-Panel V2 开发的第三方应用，非极空间官方应用。

---

## 二、英文简介（Store listing copy）

### Short description（one line）

Music and audiobooks in one now-playing card for Sun-Panel V2.

### Full description（≤ 250 characters）

ZMusic · Audiobooks for Sun-Panel V2: Subsonic music (Jiyinyue, Navidrome) and native Audiobookshelf API in one card. Three sizes, three cover styles, lyrics, timer, optional XiaoAi speaker output. 2.0.0 is tuned for touch screens.

> This is an independent third-party app for Sun-Panel V2 and is not an official ZSpace application.

---

## 三、应用图集（新生成 5 张，按顺序上传）

位于 [`docs/screenshots/`](screenshots/)，**仅 5 张**（商店图集上限），均为 1600 × 1200（4:3）PNG、单张 387–589 KB，不超过 2 MB：

| 顺序 | 文件 | 内容说明 |
| --- | --- | --- |
| 1 | `01-overview.png` | 总览：音乐卡片与有声书卡片并排，附 2×2、4×4 缩减图和四条要点。 |
| 2 | `02-music.png` | 音乐卡片按键注解：14 个编号引线，标注顶行 5 个键（定时剩余、红心、切换媒体库、小爱投放、打开音乐库）、封面与歌词进度、底部 6 个控件。 |
| 3 | `03-guide.png` | 尺寸与外观：2×2 / 2×4 / 4×4 的差异，方形封面、黑胶唱片、纯黑胶碟片三种样式，以及卡片底色与圆角。 |
| 4 | `04-audiobook.png` | 有声书卡片按键注解：11 个编号引线，附 4×4 与黑胶样式、听书乐库页。 |
| 5 | `05-config.png` | 连接与设置：三套媒体库的端口与分工，小爱音箱桥接服务的 compose 要点，凭证加密、内外网双地址。 |

应用图标：`public/icon.png`（240×240 PNG，随安装包附带 `icon.png`）。

> 旧版图集已归档至 `docs/screenshots/legacy/`，**本次勿选**。

---

## 四、更新日志（商店「版本更新说明」可直接复制）

2.0.0 是一次大版本更新：卡片按手机触屏重做，尺寸、按键和设置页都有调整。

**为什么去掉 1×2 / 2×1 / 1×full 小卡片**

这一版把卡片交互改成了适配手机等触屏浏览器：控件不再一直摊在卡片上，而是鼠标移入或手指点按卡片才出现，空闲 4 秒或点卡片外面自动收起。卡片越小，按键越挤，手指越容易点错，进度条和歌词也没地方放。所以只保留 2×2、2×4、4×4 三种尺寸，最小的 2×2 也有 5 个独立控件和完整的进度条。旧卡片如果还是这三种尺寸，升级后卡片上会提示「当前尺寸已不支持，请将卡片调整为 2×2 或更大」，在卡片编辑里改选 2×2、2×4 或 4×4 即可。

**卡片与交互**

- 三种尺寸：2×2 紧凑、2×4 推荐、4×4 大屏，按卡片大小自动排版。
- 右上角按键常显：定时剩余、红心收藏、切换媒体库、小爱音箱投放、打开音乐库。切换媒体库按钮只在这张卡片配置了两套及以上媒体库时出现。
- 底部控件：音乐 6 个——随便听听、播放模式、上一首、播放 / 暂停、下一首、定时停止；2×2 卡片没有播放模式，共 5 个。有声书 4 个——后退、播放 / 暂停、前进、定时停止。
- 播放模式改为三态切换：顺序循环、随机播放、单曲循环。
- 进度条常显，播放时蓝色进度随手跳动；2×4、4×4 带单行歌词，2×2 不显示歌词。
- 有声书用章节清单代替歌词，点封面或唱针展开章节，当前章节点亮；快退、快进秒数可在设置里按 15–90 秒调节。
- 三种封面样式（方形专辑封面、黑胶唱片、纯黑胶碟片）、三种底色（封面背景、毛玻璃、纯色底）、四档圆角、卡片图标可选。
- 桌面端鼠标移入显示控件，移出收起；手机等触屏点一下卡片显示控件，顶行按键和进度条可直接操作。

**设置页**

- 分为连接设置、小爱音箱投放（可选）、卡片显示、播放控件四块。
- 卡片显示：上方实时预览，下面依次是图标、封面样式、底色与不透明度、圆角。
- 播放控件按媒体库 1 / 2 / 3 切换：音乐库可开关歌词显示，有声书库设置快退快进秒数。

**小爱音箱投放（新增，可选）**

- 配套桥接服务已发布 Docker 镜像 `ghcr.io/lgcscu/zmusic-bridge:2.0.0`，支持 amd64 与 arm64，一条 compose 即可部署在 NAS 上。
- 在设置页填入桥接服务地址与管理口令，刷新并选中音箱后，点卡片上的 MI 图标即可投放；投放中图标旋转，点一下切回本机播放。投放完成后按钮恢复可点，点「随便听听」新建会话后播放 / 暂停与切歌照常生效。
- 投放后整条播放队列交给桥接服务托管：自动连播与切歌、暂停恢复、定时停止、有声书按章节快退快进与跨章都在音箱端执行，关掉微应用页面也会继续。音乐卡片的「上一首 / 下一首」是切歌，投放到音箱时音乐进度条只读；有声书「上一首 / 下一首」是 ±15–90 秒快退快进，进度条可拖动（按字节比例估算位置，可能有 1–3 秒误差）。
- 本机播放中点击 MI 从当前位置续播；切回本机或页面刷新后重新投放会自动接管桥接上仍存在的会话；桥接容器重启后会话显示「已中断」，点播放从原位置续播。
- 定时停止在音箱模式下由桥接执行，关掉页面也会到点暂停；小米云短暂异常会自动退避重试并在卡片给出提示。
- 米家扫码登录和账号凭据只存在桥接服务本地，微应用不接触小米账号。不部署桥接服务也不影响其他功能。
- 说明：小爱音箱桥接属于比较基础的实现，参考了社区公开的小爱音箱 Docker 播放做法，仅供学习研究与个人自托管使用；不保证长期稳定性，也不保证不触发米家 / 小米账号风控，建议使用小号尝试，风险自负。

**其他**

- 修复媒体库 3 端口提示，改为 Audiobookshelf 官方默认 13378，容器改过端口的以实际为准。
- 修复通过 HTTP 地址访问 Sun-Panel 时设置页无法保存凭证的问题：凭证加密改用纯 JS AES-GCM，HTTP 与 HTTPS 通用，已保存的凭证无需重新填写。
- 中英文语言包的提示文案同步更新。

---

## 五、商店表单填写建议

| 表单项 | 建议填写 |
| --- | --- |
| 应用名称 | 极音乐·有声书 |
| 应用标识 / MicroAppID | `lgcscu-zmusic`（必须与包内 `app.json` 一致） |
| 版本号 | `2.0.0` |
| 安装包 | `packages/lgcscu-zmusic-2.0.0.zip` |
| 应用分类 | 影音 |
| 开源仓库地址 | <https://github.com/lgcscu/sunpanel-zmusic> |
| 反馈方式 | GitHub Issues：<https://github.com/lgcscu/sunpanel-zmusic/issues> |
| 应用图集 | 依次上传 `docs/screenshots/01-overview.png` 至 `05-config.png` |
| 版本更新说明 | 复制本文第四节 |

---

## 六、安装包校验值

- 文件：`packages/lgcscu-zmusic-2.0.0.zip`
- 大小：306,300 字节
- SHA-256：`4def6d3e57f26b4370b38c15bfc87cbfd74642eeaf15074740f3ab17f33004f8`
- 包内文件：`app.json`、`icon.png`、`locales/en-US.json`、`locales/zh-CN.json`、`main.js`、`sun-panel-logo.png`

---

## 七、桥接服务与部署资料

- 镜像：`ghcr.io/lgcscu/zmusic-bridge:2.0.0`（同时提供 `latest` 与 `2.0.0` 标签；旧名 `zmusic-xiaoai-bridge` 已停更，请使用新镜像名）
- 架构：linux/amd64、linux/arm64
- 部署文档：[`bridge/README.md`](../bridge/README.md)（compose、NAS 图形 Compose、docker run 三种方式、会话接口说明、风控声明）
- 标准 compose 示范：[`bridge/docker-compose.yml`](../bridge/docker-compose.yml)，口令放在同目录 `.env`（参考 `.env.example`）
- 默认端口：8099；数据卷：`/data`；容器以非 root 用户运行
- 能力接口：`/api/session/play`、`/api/session/command`、`/api/session`（`session-v1`），`/api/stream`（`stream-v2` 滑动续期令牌）
- 自测：`cd bridge && npm test`（27 个自动化用例）、`npm run soak`（默认 60 分钟稳定性长跑，实测 36 轮 / 396 步全通过）
