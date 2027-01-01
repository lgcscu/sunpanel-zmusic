# 发布与上架说明（v2.0.0）

> 当前状态：`v2.0.0` 为本轮发布版本。卡片按手机等触屏浏览器重做，尺寸收为 `2×2 / 2×4 / 4×4`，新增小爱音箱投放（GHCR 镜像 `ghcr.io/lgcscu/zmusic-bridge:2.0.0`）与按键注解图集。中英文简介、更新日志与商店表单见 [`RELEASE_NOTES_v2.0.0.md`](RELEASE_NOTES_v2.0.0.md)。历史时间线见文末。

## 1. 基本信息

| 项目 | 内容 |
| --- | --- |
| 应用名称 | 极音乐·有声书 |
| 开发者标识（author） | `lgcscu` |
| 应用标识（microAppId） | `lgcscu-zmusic` |
| 版本号（version） | `2.0.0` |
| 安装包 | `packages/lgcscu-zmusic-2.0.0.zip` |
| 源码仓库 | <https://github.com/lgcscu/sunpanel-zmusic> |
| 反馈方式 | GitHub Issues <https://github.com/lgcscu/sunpanel-zmusic/issues> |
| 桥接镜像 | `ghcr.io/lgcscu/zmusic-bridge:2.0.0`、`latest`（linux/amd64、linux/arm64） |

v2.0.0 保留双内容形态：媒体库 1 / 2 走 Subsonic 标准协议听音乐，媒体库 3 直连 Audiobookshelf 官方 API 听书；卡片交互改为悬停 / 点按显示控件，新增右上角常显按键与可选的小爱音箱投放。

## 2. 版本号与标识规则

| 字段 | 说明 | 值 |
| --- | --- | --- |
| `author` | 作者标识，不含特殊符号 | `lgcscu` |
| `microAppId` | `作者-应用名` 格式 | `lgcscu-zmusic` |
| `version` | 语义化版本；大版本升级为主版本号 +1 | `2.0.0` |

版本来源为 `config/app.config.js` 的 `version`，`npm run gen` 写入 `app.json`，`npm run build` 注入构建产物。

## 3. 微应用商店上传

安装包选择：`packages/lgcscu-zmusic-2.0.0.zip`。

| 表单项 | 填写内容 |
| --- | --- |
| 应用名称 | 极音乐·有声书 |
| 应用标识 / MicroAppID | `lgcscu-zmusic`（必须与包内 `app.json` 一致） |
| 版本号 | `2.0.0` |
| 应用分类 | 影音 |
| 开源仓库地址 | <https://github.com/lgcscu/sunpanel-zmusic> |
| 反馈方式 | GitHub Issues：<https://github.com/lgcscu/sunpanel-zmusic/issues> |
| 应用图集 | `docs/screenshots/01-overview.png`、`02-music.png`、`03-guide.png`、`04-audiobook.png`、`05-config.png`（按顺序 5 张） |
| 中文 / 英文简介与版本更新说明 | 复制 [`RELEASE_NOTES_v2.0.0.md`](RELEASE_NOTES_v2.0.0.md) 第一、二、四节 |

Audiobookshelf 接入说明见 [`AUDIOBOOKSHELF.md`](AUDIOBOOKSHELF.md)；桥接服务部署见 [`../bridge/README.md`](../bridge/README.md)。

## 4. GitHub 发布

- 仓库：<https://github.com/lgcscu/sunpanel-zmusic>
- `main` 与 tag `v2.0.0` 指向 v2.0.0 发布提交。
- Release：<https://github.com/lgcscu/sunpanel-zmusic/releases/tag/v2.0.0>
- 附件：`lgcscu-zmusic-2.0.0.zip`，直链 <https://github.com/lgcscu/sunpanel-zmusic/releases/download/v2.0.0/lgcscu-zmusic-2.0.0.zip>
- 历史版本 `v1.3.8`、`v1.3.7`、`v1.3.6`、`v1.3.2`、`v1.3.1`、`v1.3.0` 保留。
- 2027-01-01 同版本覆盖更新：播放会话交由桥接托管（连播、暂停恢复、定时、有声书快进快退与拖动），微应用与桥接均加固；修复投放状态机（按钮 pending 残留、新会话 revision 回退导致控件失灵）；版本号保持 `2.0.0`，安装包、Release 附件、tag `v2.0.0` 与 GHCR 镜像同步替换。桥接 60 分钟稳定性长跑 36 轮 / 396 步全部通过。随后再次同版本覆盖：凭证加密改用纯 JS AES-GCM（`@noble/ciphers` + `@noble/hashes`），修复 HTTP 地址访问 Sun-Panel 时设置页无法保存凭证的问题，重新打包并替换 Release 附件。

### 发布步骤

1. 本地执行 `npm run gen && npm run lint && npm run build && npm run pack`，确认 `packages/lgcscu-zmusic-2.0.0.zip` 已生成；
2. 同步源码到发布仓库，推送 `main` 与 tag `v2.0.0`；
3. 调用 GitHub REST API `POST /repos/lgcscu/sunpanel-zmusic/releases` 创建 Release（`tag_name: v2.0.0`），再 `POST /repos/.../releases/<id>/assets?name=lgcscu-zmusic-2.0.0.zip` 上传附件；也可在网页端 **Draft a new release** 选择 tag 粘贴说明并拖入 zip。

## 5. GitHub Actions 与镜像

| 工作流 | 文件 | 状态 | 说明 |
| --- | --- | --- | --- |
| Bridge Docker Image | `.github/workflows/bridge-image.yml` | 正常 | 推送 `main` 且改动 `bridge/**` 或 `v*` 标签时，构建 `linux/amd64`、`linux/arm64` 镜像并推送 GHCR；`v2.0.0` 标签生成 `2.0.0`、`2.0`、`2`、`latest` 等标签 |
| Build and Release | `.github/workflows/build.yml` | Checkout 步骤失败 | 仓库对象格式为 sha256，`actions/checkout@v4` 找不到对应 ref；Release 改用 REST API 手工创建，不影响商店上传 |

镜像构建工作流用 REST tarball 下载源码（`GET /repos/{repo}/tarball/{sha}`），不依赖 Checkout。镜像标签：

- `ghcr.io/lgcscu/zmusic-bridge:2.0.0`（发布版本，compose 示范使用）
- `ghcr.io/lgcscu/zmusic-bridge:latest`
- 旧镜像名 `ghcr.io/lgcscu/zmusic-xiaoai-bridge` 已停更；工作流支持配置 `DOCKERHUB_USERNAME` / `DOCKERHUB_TOKEN` 后可选同步推送 Docker Hub

## 6. 安装包结构（v2.0.0）

`packages/lgcscu-zmusic-2.0.0.zip` 结构（全部位于 zip 根目录，无 `.map` 或源码）：

```text
lgcscu-zmusic-2.0.0.zip
├── app.json              # microAppId=lgcscu-zmusic, version=2.0.0, debug=false
├── icon.png              # 应用图标
├── locales/en-US.json    # 英文语言包
├── locales/zh-CN.json    # 中文语言包
├── main.js               # 构建产物
└── sun-panel-logo.png    # 平台图标
```

校验命令：

```bash
sha256sum packages/lgcscu-zmusic-2.0.0.zip
unzip -l packages/lgcscu-zmusic-2.0.0.zip
unzip -p packages/lgcscu-zmusic-2.0.0.zip app.json
```

## 7. 发布自检

- [x] `config/app.config.js`、`app.json`、`package.json`、`package-lock.json` 版本均为 `2.0.0`，`microAppId` 均为 `lgcscu-zmusic`。
- [x] `npm run lint` 通过，`npm run build`、`npm run pack` 成功。
- [x] `packages/lgcscu-zmusic-2.0.0.zip` 已生成且结构符合第 6 节。
- [x] GitHub 已推送 `main` 与 `v2.0.0` tag，Release 附件存在 `lgcscu-zmusic-2.0.0.zip`。
- [x] GHCR 存在 `ghcr.io/lgcscu/zmusic-bridge:2.0.0` 与 `latest`。
- [x] 仓库与文档已脱敏：不含个人邮箱、个人 NAS 地址与账号名。
- [ ] 微应用商店上传 `lgcscu-zmusic-2.0.0.zip`，填写 `RELEASE_NOTES_v2.0.0.md` 中的简介、更新日志，并上传 5 张新图集。

## 8. 安装包校验值（v2.0.0）

- 文件：`packages/lgcscu-zmusic-2.0.0.zip`
- 大小：306,300 字节
- SHA-256：`4def6d3e57f26b4370b38c15bfc87cbfd74642eeaf15074740f3ab17f33004f8`

## 9. 版本时间线

- `v2.0.0`（2026-12-31）：大版本。三种尺寸（移除 1×2 / 2×1 / 1×full，适配手机触屏）、常显进度条与右上角按键、三态播放模式、设置页「卡片显示 / 播放控件」分组、小爱音箱投放与桥接镜像、按键注解图集。
- `v1.3.8`（2026-12-25）：多卡片独立配置、ABS 官方搜索与书籍化交互、播放错误可视化、m4b 单文件多章节。
- `v1.3.7`（2026-12-24）：歌单完整管理、歌曲清单分页与批量确认、当前页筛选。
- `v1.3.6`（2026-12-23）：Media Session、切库提速、歌词与控件排版。
- 更早版本：`v1.3.5`、`v1.3.4`、`v1.3.3`、`v1.3.2`、`v1.3.1`、`v1.3.0`。
