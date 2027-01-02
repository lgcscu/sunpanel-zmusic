# 发布与上架说明（v2.1.0）

> 当前状态：`v2.1.0` 为本轮发布版本。音频流处理重做：从头播放与切歌全程原码透传，仅中途投放与单文件多章节按需切片（桥接镜像 `ghcr.io/lgcscu/zmusic-bridge:2.1.0` 内置 ffmpeg）；微应用与桥接版本号统一为 `2.1.0`。中英文简介、更新日志与商店表单见 [`RELEASE_NOTES_v2.1.0.md`](RELEASE_NOTES_v2.1.0.md)。历史时间线见文末。

## 1. 基本信息

| 项目 | 内容 |
| --- | --- |
| 应用名称 | 极音乐·有声书 |
| 开发者标识（author） | `lgcscu` |
| 应用标识（microAppId） | `lgcscu-zmusic` |
| 版本号（version） | `2.1.0` |
| 安装包 | `packages/lgcscu-zmusic-2.1.0.zip` |
| 源码仓库 | <https://github.com/lgcscu/sunpanel-zmusic> |
| 反馈方式 | GitHub Issues <https://github.com/lgcscu/sunpanel-zmusic/issues> |
| 桥接镜像 | `ghcr.io/lgcscu/zmusic-bridge:2.1.0`、`2.1`、`latest`（linux/amd64、linux/arm64，内置 ffmpeg） |

v2.1.0 保留 2.0.0 的全部界面与功能，重点重做小爱音箱投放的音频流处理并修复自动连播问题。

## 2. 版本号与标识规则

| 字段 | 说明 | 值 |
| --- | --- | --- |
| `author` | 作者标识，不含特殊符号 | `lgcscu` |
| `microAppId` | `作者-应用名` 格式 | `lgcscu-zmusic` |
| `version` | 语义化版本；微应用与桥接版本号对齐 | `2.1.0` |

版本来源为 `config/app.config.js` 的 `version`，`npm run gen` 写入 `app.json`，`npm run build` 注入构建产物；桥接版本在 `bridge/package.json`，compose 镜像标签与之保持一致。

## 3. 微应用商店上传

安装包选择：`packages/lgcscu-zmusic-2.1.0.zip`。

| 表单项 | 填写内容 |
| --- | --- |
| 应用名称 | 极音乐·有声书 |
| 应用标识 / MicroAppID | `lgcscu-zmusic`（必须与包内 `app.json` 一致） |
| 版本号 | `2.1.0` |
| 应用分类 | 影音 |
| 开源仓库地址 | <https://github.com/lgcscu/sunpanel-zmusic> |
| 反馈方式 | GitHub Issues：<https://github.com/lgcscu/sunpanel-zmusic/issues> |
| 应用图集 | 沿用 2.0.0 已上传的 5 张（`docs/screenshots/01-overview.png` 至 `05-config.png`），界面无变化 |
| 中文 / 英文简介与版本更新说明 | 复制 [`RELEASE_NOTES_v2.1.0.md`](RELEASE_NOTES_v2.1.0.md) 第一、二、四节 |

Audiobookshelf 接入说明见 [`AUDIOBOOKSHELF.md`](AUDIOBOOKSHELF.md)；桥接服务部署见 [`../bridge/README.md`](../bridge/README.md)。

## 4. GitHub 发布

- 仓库：<https://github.com/lgcscu/sunpanel-zmusic>
- `main` 与 tag `v2.1.0` 指向 v2.1.0 发布提交。
- Release：<https://github.com/lgcscu/sunpanel-zmusic/releases/tag/v2.1.0>
- 附件：`lgcscu-zmusic-2.1.0.zip`，直链 <https://github.com/lgcscu/sunpanel-zmusic/releases/download/v2.1.0/lgcscu-zmusic-2.1.0.zip>
- 历史版本 `v2.0.0`、`v1.3.8`、`v1.3.7`、`v1.3.6`、`v1.3.2`、`v1.3.1`、`v1.3.0` 保留。

### 发布步骤

1. 本地执行 `npm run gen && npm run lint && npm run build && npm run pack`，确认 `packages/lgcscu-zmusic-2.1.0.zip` 已生成；
2. 同步源码到发布仓库，推送 `main` 与 tag `v2.1.0`；
3. 调用 GitHub REST API `POST /repos/lgcscu/sunpanel-zmusic/releases` 创建 Release（`tag_name: v2.1.0`），再 `POST /repos/.../releases/<id>/assets?name=lgcscu-zmusic-2.1.0.zip` 上传附件；也可在网页端 **Draft a new release** 选择 tag 粘贴说明并拖入 zip。

## 5. GitHub Actions 与镜像

| 工作流 | 文件 | 状态 | 说明 |
| --- | --- | --- | --- |
| Bridge Docker Image | `.github/workflows/bridge-image.yml` | 正常 | 推送 `main` 且改动 `bridge/**` 或 `v*` 标签时，构建 `linux/amd64`、`linux/arm64` 镜像并推送 GHCR；`v2.1.0` 标签生成 `2.1.0`、`2.1`、`2`、`latest` 等标签 |
| Build and Release | `.github/workflows/build.yml` | Checkout 步骤失败 | 仓库对象格式为 sha256，`actions/checkout@v4` 找不到对应 ref；Release 改用 REST API 手工创建，不影响商店上传 |

镜像构建工作流用 REST tarball 下载源码（`GET /repos/{repo}/tarball/{sha}`），不依赖 Checkout。镜像标签：

- `ghcr.io/lgcscu/zmusic-bridge:2.1.0`（发布版本，compose 示范使用）
- `ghcr.io/lgcscu/zmusic-bridge:2.1`、`latest`
- 旧镜像名 `ghcr.io/lgcscu/zmusic-xiaoai-bridge` 已停更；工作流支持配置 `DOCKERHUB_USERNAME` / `DOCKERHUB_TOKEN` 后可选同步推送 Docker Hub

## 6. 安装包结构（v2.1.0）

`packages/lgcscu-zmusic-2.1.0.zip` 结构（全部位于 zip 根目录，无 `.map` 或源码）：

```text
lgcscu-zmusic-2.1.0.zip
├── app.json              # microAppId=lgcscu-zmusic, version=2.1.0, debug=false
├── icon.png              # 应用图标
├── locales/en-US.json    # 英文语言包
├── locales/zh-CN.json    # 中文语言包
├── main.js               # 构建产物
└── sun-panel-logo.png    # 平台图标
```

校验命令：

```bash
sha256sum packages/lgcscu-zmusic-2.1.0.zip
unzip -l packages/lgcscu-zmusic-2.1.0.zip
unzip -p packages/lgcscu-zmusic-2.1.0.zip app.json
```

## 7. 发布自检

- [x] `config/app.config.js`、`app.json`、`package.json`、`package-lock.json` 版本均为 `2.1.0`，`microAppId` 均为 `lgcscu-zmusic`。
- [x] `npm run lint` 通过，`npm run build`、`npm run pack` 成功。
- [x] `packages/lgcscu-zmusic-2.1.0.zip` 已生成且结构符合第 6 节。
- [x] 产物无新增禁用标识符：`dist/main.js` 中 `XMLHttpRequest`、`axios`、`WebSocket`、`sendBeacon` 均为 0；唯一一处 `fetch(` 来自平台 SDK 语言包加载器（与 2.0.0 一致）。
- [x] 桥接 `npm test` 30/30 通过；本地真实 ffmpeg 冒烟通过（copy-flac / copy-mp3 / flac / 整文件透传）。
- [x] GitHub 已推送 `main` 与 `v2.1.0` tag，Release 附件存在 `lgcscu-zmusic-2.1.0.zip`（311,740 字节，含同版本修订）。
- [x] GHCR 存在 `ghcr.io/lgcscu/zmusic-bridge:2.1.0`（amd64/arm64，镜像历史含 `apk add ffmpeg`）与 `latest`。
- [x] 仓库与文档已脱敏：不含个人邮箱、个人 NAS 地址与账号名。
- [ ] 微应用商店上传 `lgcscu-zmusic-2.1.0.zip`，填写 `RELEASE_NOTES_v2.1.0.md` 中的简介、更新日志。
- [x] 极空间 Compose 实测（2027-01-02，Z4Pro+）：按 `nas-compose.yml` 格式新建项目可拉取 2.1.0 镜像并启动，`/api/health` 返回 `version:2.1.0`、`features:["session-v1","stream-v2","slice-ffmpeg"]`；实测发现 NAS bind 目录属主为 root，容器默认 node(1000) 报 `EACCES /data/.state.json`，compose 已补 `user: "0:0"` 并写入 README；生产 `zmusic-bridge` 项目已由 2.0.0 升级到 2.1.0，数据卷与口令保持不变。

## 8. 安装包校验值（v2.1.0）

- 文件：`packages/lgcscu-zmusic-2.1.0.zip`
- 大小：311,740 字节
- SHA-256：`46a7439f64bf4a0ebc32b8c20481a6054ac675eb59199b6cf8cfb9657958e3ef`

## 9. 版本时间线

- `v2.1.0`（2027-01-02）：音频流处理重做（原码透传为主、中途投放与单文件多章节按需 ffmpeg 切片、能力协商 `slice-ffmpeg`、旧桥接拒绝中途投放并提示升级、缺 ffmpeg 退化提示）；修复切片小流提前读完导致自动连播卡住；切库二次确认、歌词加载占位、播放失败分级提示、投放态媒体会话维持；桥接镜像内置 ffmpeg，微应用与桥接版本号对齐。同版本修订：全局账户配置分层（内外网入口共用）、连接错误细化提示、音箱写命令串行队列与快照反向校准、MI 提示简化及默认本地播放、被动退出后恢复连接不自动音箱播放。
- `v2.0.0`（2026-12-31）：大版本。三种尺寸（移除 1×2 / 2×1 / 1×full，适配手机触屏）、常显进度条与右上角按键、三态播放模式、设置页「卡片显示 / 播放控件」分组、小爱音箱投放与桥接镜像、按键注解图集；同日多次同版本覆盖修复 38 项问题与凭证加密。
- `v1.3.8`（2026-12-25）：多卡片独立配置、ABS 官方搜索与书籍化交互、播放错误可视化、m4b 单文件多章节。
- `v1.3.7`（2026-12-24）：歌单完整管理、歌曲清单分页与批量确认、当前页筛选。
- `v1.3.6`（2026-12-23）：Media Session、切库提速、歌词与控件排版。
- 更早版本：`v1.3.5`、`v1.3.4`、`v1.3.3`、`v1.3.2`、`v1.3.1`、`v1.3.0`。
