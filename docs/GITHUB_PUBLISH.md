# 发布与上架说明（v1.3.6）

本文档对照 Sun-Panel 官方开发文档（<https://doc.sun-panel.top/zh_cn/micro_app_dev/publish.html>）整理，记录发布标识、商店上架资料与 GitHub Release 发布状态。

> 当前状态：`v1.3.6` 已发布：GitHub `main`、tag `v1.3.6` 与 Release 附件 `lgcscu-zmusic-1.3.6.zip` 均已完成推送/上传；微应用商店上架资料（中英文简介、更新日志、5 张图集）见 [`RELEASE_NOTES_v1.3.6.md`](RELEASE_NOTES_v1.3.6.md)。应用定位为「**音乐 + 有声书，不只是音乐**」。后续修订（应用改名「极音乐·有声书」、图标统一 240×240、商店图集收敛至 5 张）已推送 `cc8c4bb` 并替换 `v1.3.6` Release 附件（201,912 字节，公开直链 SHA-256 已核对）。2026-12-23 修订（Media Session、切库与刷新提速、1×full 歌词与控件、2×4 排版与标题避让、封面统一 512 档等）已推送至 `main`（`088a683`）并再次替换 `v1.3.6` Release 附件（209,151 字节，公开直链 SHA-256 已核对）。

## 1. 本次发布标识

| 项目 | 值 |
| --- | --- |
| 应用显示名称 | 极音乐·有声书（ZMusic · Audiobooks） |
| 小部件名称 | 极音乐·有声书 · 正在播放 |
| 开发者标识（author） | `lgcscu` |
| 应用标识（microAppId） | `lgcscu-zmusic` |
| 版本号（version） | `1.3.6` |
| 安装包 | `packages/lgcscu-zmusic-1.3.6.zip` |
| 源码仓库 | <https://github.com/lgcscu/sunpanel-zmusic> |
| 应用组件 | `zmusic-config`（配置页）、`zmusic-main`（主页面）、`zmusic-now-playing`（小部件） |

v1.3.6 的核心是**双内容形态**：媒体库 1 / 2 走 Subsonic 标准协议听音乐，媒体库 3 直连 Audiobookshelf 官方 API 听有声书；同一套卡片与乐库界面按媒体库切换歌词与章节、控件与收藏语义。同时补齐内外网双地址、密钥加密存储与 2×2 / 1×full 章节布局修正。

## 2. 规范自查（对照官方文档）

| 规范项 | 要求 | 本项目 |
| --- | --- | --- |
| `appJsonVersion` | 当前最新 `1.1` | `1.1` |
| `author` | 作者标识，不能含特殊符号 | `lgcscu` |
| `microAppId` | `作者-应用名` 格式 | `lgcscu-zmusic` |
| `version` | 语义化版本 | `1.3.6` |
| `entry` | 入口文件路径 | `main.js` |
| `icon` | 图标文件名（位于 `public/`） | `icon.png`（240×240 PNG） |
| `debug` | 正式发布为 `false` | `false` |
| 页面名 / 小部件名 | 小写字母 + 连字符 | `zmusic-config`、`zmusic-main`、`zmusic-now-playing` |
| 国际化 | `appJsonVersion: 1.1` 使用 `$t:` + `locales/` | `zh-CN` / `en-US`，默认 `zh-CN` |
| 权限声明 | 准确声明所需权限 | `network`、`dataNode` |
| 网络白名单 | 使用 `network` 必须配置 `networkDomains` | `["*"]`（用户自填地址不固定，见下方说明） |
| 数据节点 | 配置持久化存储 | `config`，`scope: user`、`isPublic: false` |
| 打包产物 | `app.json`、`main.js` 与静态资源全部位于 zip 根目录 | 符合，见第 5 节 |

### 审核备注（权限与网络说明）

- `network`：用于访问用户自行填写的极空间 NAS / Subsonic 服务与 Audiobookshelf 服务地址（内网 IP、DDNS 域名、反向代理域名与端口均可能不同），不连接任何第三方服务，不收集、不上传用户数据。地址由每个用户各自配置，无法枚举固定域名，因此 `networkDomains` 声明为 `["*"]`。
- `dataNode`：仅使用 `config` 节点保存用户自己的连接地址、媒体库账号密码与 Audiobookshelf API 密钥（`scope: user`、`isPublic: false`，仅当前登录账号可读写）。v1.3.6 起密码与密钥在保存时加密，运行时自动还原。
- Subsonic 侧通过标准 `star` / `unstar`、`getLyricsBySongId` 等接口读写用户自己的媒体库；Audiobookshelf 侧通过官方 `/api` 的 Bearer Token 读取书籍/章节/系列并上报进度、书签。两者均不涉及新增权限；Media Session 为浏览器标准能力。
- 未使用 `iframe`、`systemMonitor`，因此未声明对应权限。

## 3. 微应用商店上传资料

安装包选择：`packages/lgcscu-zmusic-1.3.6.zip`。

| 表单项 | 建议填写 |
| --- | --- |
| 应用名称 | 极音乐·有声书 |
| 应用标识 / MicroAppID | `lgcscu-zmusic`（必须与包内 `app.json` 一致） |
| 版本号 | `1.3.6` |
| 所属分类 | 影音 |
| 收费方式 | 免费 |
| 三方内购 | 不含 |
| 开源仓库地址 | <https://github.com/lgcscu/sunpanel-zmusic> |
| 反馈方式 | `https://github.com/lgcscu/sunpanel-zmusic/issues` |
| 应用图标 | `public/icon.png`（包内已包含 `icon.png`） |
| 应用图集 | 5 张（商店上限）：`docs/screenshots/01-overview.png`、`02-music.png`、`03-audiobook.png`、`04-features.png`、`05-config.png`（均为 1600×1200 推荐尺寸、4:3、PNG、单张不超过 2MB，按顺序上传；第 5 张已合并内外网与凭证安全要点）。`01-library.png`、`02-widget.png`、`03-config.png`、`04-overview.png` 为历史图集，本次勿选。 |

中英文简介、更新日志、Release Notes 与图集清单：当前版本见 [`RELEASE_NOTES_v1.3.6.md`](RELEASE_NOTES_v1.3.6.md)（音乐 + 有声书双能力定位）；历史版本见 [`RELEASE_NOTES_v1.3.2.md`](RELEASE_NOTES_v1.3.2.md)、[`RELEASE_NOTES_v1.3.1.md`](RELEASE_NOTES_v1.3.1.md)。Audiobookshelf 官方 API 接入结论见 [`AUDIOBOOKSHELF.md`](AUDIOBOOKSHELF.md)。

## 4. GitHub Release

### 4.1 当前发布状态

- 仓库：<https://github.com/lgcscu/sunpanel-zmusic>
- `main` 与 tag `v1.3.6` 指向 v1.3.6 修订提交。
- Release：<https://github.com/lgcscu/sunpanel-zmusic/releases/tag/v1.3.6>
- 附件：`lgcscu-zmusic-1.3.6.zip`（209,151 字节），直链 <https://github.com/lgcscu/sunpanel-zmusic/releases/download/v1.3.6/lgcscu-zmusic-1.3.6.zip>
- 历史版本 `v1.3.1`、`v1.3.0`、`v1.2.0`、`v1.1.0` 保留；旧标识 `lgcscu-001` 的安装包与 Release 已清理。

### 4.2 自动构建说明

`.github/workflows/build.yml` 在推送 `main` 或 `v*` tag 时执行 `npm ci → lint → 校验图集 → npm run pack → 创建 Release 并附加 zip`。此前 GitHub Actions 在 `actions/checkout` 步骤失败（`couldn't find remote ref <commit sha>`，与仓库 sha256 对象格式相关），属于 CI 拉取环境问题，与源码及打包脚本无关。因此 Release 通过 GitHub REST API 手动创建并上传附件完成。

### 4.3 手动创建 Release 并上传 zip（Actions 不可用时）

1. 本地执行 `npm run pack`，确认 `packages/lgcscu-zmusic-<version>.zip` 已生成；
2. 推送代码与 tag 后，调用 GitHub REST API `POST /repos/lgcscu/sunpanel-zmusic/releases` 创建 Release（`tag_name: v1.3.6`），再调用 `POST /repos/.../releases/<id>/assets?name=<zip>` 上传附件；
3. 或在网页 <https://github.com/lgcscu/sunpanel-zmusic/releases> 点击 **Draft a new release**，选择 tag `v1.3.6`，粘贴 `docs/RELEASE_NOTES_v1.3.6.md` 中的 Release Notes 并拖入 zip，点击 **Publish release**。

## 5. 安装包内容核验

`packages/lgcscu-zmusic-1.3.6.zip` 结构（全部位于 zip 根目录，无多余 `.map` 或源码文件）：

```
lgcscu-zmusic-1.3.6.zip
├── app.json              # microAppId=lgcscu-zmusic, version=1.3.6, debug=false
├── main.js               # 组件入口（已构建）
├── icon.png              # 应用图标 240×240
├── sun-panel-logo.png    # Sun Panel Logo
└── locales/
    ├── zh-CN.json
    └── en-US.json
```

核验命令：

```bash
unzip -l packages/lgcscu-zmusic-1.3.6.zip
unzip -p packages/lgcscu-zmusic-1.3.6.zip app.json
```

## 6. 发布前检查清单

- [x] `config/app.config.js`、`app.json`、`package.json`、`package-lock.json` 中版本均为 `1.3.6`，`microAppId` 均为 `lgcscu-zmusic`。
- [x] 已执行 `npm run lint`、`npx vite build`、`npm run pack`；测试页六尺寸与 ABS 场景已验收。
- [x] `packages/lgcscu-zmusic-1.3.6.zip` 已生成且结构符合第 5 节。
- [x] GitHub 已推送 `main` 与 `v1.3.6` tag，Release 附件中存在 `lgcscu-zmusic-1.3.6.zip`（大小与 SHA-256 已核对）。
- [ ] 微应用商店上传 `lgcscu-zmusic-1.3.6.zip` 并填写 `docs/RELEASE_NOTES_v1.3.6.md` 中的简介与更新日志（图集使用 5 张新图）。
- [ ] 等待微应用商店版本更新审核结果。

## 7. 安装包校验值（v1.3.6）

- 文件：`packages/lgcscu-zmusic-1.3.6.zip`
- 大小：209151 字节
- SHA-256：`e538cc4606a450ab6a273f65c94b0e14b8f372f0abe580f9dfe7d179f047ebdc`
