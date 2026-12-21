# 发布与上架说明（v1.3.0）

本文档对照 Sun-Panel 官方开发文档（<https://doc.sun-panel.top/zh_cn/micro_app_dev/publish.html>）整理，记录 v1.3.0 的发布标识、商店上架资料与 GitHub Release 发布方式。

> 当前状态：`packages/lgcscu-zmusic-1.3.0.zip` 已提交 **Sun-Panel 微应用商店审核**；GitHub `main` 与 tag `v1.3.0` 已推送，Release `v1.3.0` 已附带 `lgcscu-zmusic-1.3.0.zip`。

## 1. 本次发布标识

| 项目 | 值 |
| --- | --- |
| 应用显示名称 | 极音乐 |
| 小部件名称 | 极音乐 · 正在播放 |
| 开发者标识（author） | `lgcscu` |
| 应用标识（microAppId） | `lgcscu-zmusic`（旧值 `lgcscu-001` 已废弃） |
| 版本号（version） | `1.3.0` |
| 安装包 | `packages/lgcscu-zmusic-1.3.0.zip` |
| 源码仓库 | <https://github.com/lgcscu/sunpanel-zmusic> |
| 应用组件 | `zmusic-config`（配置页）、`zmusic-main`（主页面）、`zmusic-now-playing`（小部件） |

旧标识 `lgcscu-001` 不符合官方 `microAppId = 作者-应用名` 的命名规范，本次统一修正为 `lgcscu-zmusic`；安装包名随 `app.json` 自动变为 `lgcscu-zmusic-1.3.0.zip`。页面名与小部件名均满足「小写字母 + 连字符」规范，无需修改。

## 2. 规范自查（对照官方文档）

| 规范项 | 要求 | 本项目 |
| --- | --- | --- |
| `appJsonVersion` | 当前最新 `1.1` | `1.1` |
| `author` | 作者标识，不能含特殊符号 | `lgcscu` |
| `microAppId` | `作者-应用名` 格式，如 `hslr-weather` | `lgcscu-zmusic` |
| `version` | 语义化版本 | `1.3.0` |
| `entry` | 入口文件路径 | `main.js` |
| `icon` | 图标文件名（位于 `public/`） | `icon.png`（240×240 PNG） |
| `debug` | 正式发布为 `false` | `false` |
| 页面名 | 小写字母 + 连字符 | `zmusic-config`、`zmusic-main` |
| 小部件名 | 小写字母 + 连字符 | `zmusic-now-playing` |
| 国际化 | `appJsonVersion: 1.1` 使用 `$t:` + `locales/` | `zh-CN` / `en-US`，默认 `zh-CN` |
| 权限声明 | 准确声明所需权限 | `network`、`dataNode` |
| 网络白名单 | 使用 `network` 必须配置 `networkDomains` | `["*"]`（用户自填 NAS 地址不固定，见下方说明） |
| 数据节点 | 配置持久化存储 | `config`，`scope: user`、`isPublic: false` |
| 打包产物 | `app.json`、`main.js` 与静态资源全部位于 zip 根目录 | 符合，见第 5 节 |
| 生产/测试区分 | `pack:test` 自动加 `-test` 后缀并开启 `debug` | 脚本保留原模板逻辑；本次 `npm run pack` 为生产包 |

### 审核备注（权限与网络说明）

- `network`：用于访问用户自行填写的极空间 NAS / 极音乐 Subsonic 服务地址（内网 IP、DDNS 域名、反向代理域名与端口均可能不同），不连接任何第三方服务，不收集、不上传用户数据。由于地址由每个用户各自配置，无法枚举固定域名，因此 `networkDomains` 声明为 `["*"]`。
- `dataNode`：仅使用 `config` 节点保存用户自己的连接地址与媒体库账号（`scope: user`、`isPublic: false`，仅当前登录账号可读写）。
- 未使用 `iframe`、`systemMonitor`，因此未声明对应权限。

## 3. 微应用商店上传资料

安装包选择：`packages/lgcscu-zmusic-1.3.0.zip`。

| 表单项 | 建议填写 |
| --- | --- |
| 应用名称 | 极音乐 |
| 应用标识 / MicroAppID | `lgcscu-zmusic`（若表单需填写，必须与包内 `app.json` 一致） |
| 版本号 | `1.3.0` |
| 所属分类 | 影音 |
| 收费方式 | 免费 |
| 三方内购 | 不含 |
| 开源仓库地址 | <https://github.com/lgcscu/sunpanel-zmusic> |
| 反馈方式 | `https://github.com/lgcscu/sunpanel-zmusic/issues` |
| 应用图标 | `public/icon.png`（包内已包含 `icon.png`） |
| 应用图集 | `docs/screenshots/01-library.png`、`02-widget.png`、`03-config.png`、`04-overview.png`（均为 1600×1200、4:3、PNG、单张小于 2MB） |

简介、更新日志与审核说明的可复制文本见 [`docs/RELEASE_NOTES_v1.3.0.md`](RELEASE_NOTES_v1.3.0.md)。

## 4. GitHub Release

### 4.1 当前发布状态

- 仓库：<https://github.com/lgcscu/sunpanel-zmusic>
- `main` 与 tag `v1.3.0` 指向 v1.3.0 发布提交。
- Release：<https://github.com/lgcscu/sunpanel-zmusic/releases/tag/v1.3.0>
- 附件：`lgcscu-zmusic-1.3.0.zip`（100,849 字节），直链 <https://github.com/lgcscu/sunpanel-zmusic/releases/download/v1.3.0/lgcscu-zmusic-1.3.0.zip>
- 仓库中仅保留 `v1.3.0` 一个 Release 与 tag，旧标识安装包、旧 Release 与旧 tag 均已清理。

### 4.2 自动构建说明

`.github/workflows/build.yml` 在推送 `main` 或 `v*` tag 时执行 `npm ci → lint → 校验图集 → npm run pack → 创建 Release 并附加 zip`。当前 GitHub Actions 在 `actions/checkout` 步骤失败（`couldn't find remote ref <commit sha>`，runner 拉取源码时远端 git 对象格式不匹配），属于 CI 拉取环境问题，与源码及打包脚本无关。因此 v1.3.0 的 Release 通过 GitHub API 手动创建并上传附件完成。

### 4.3 手动创建 Release 并上传 zip（Actions 不可用时）

1. 本地执行 `npm run pack`，确认 `packages/lgcscu-zmusic-<version>.zip` 已生成；
2. 推送代码与 tag 后，打开 <https://github.com/lgcscu/sunpanel-zmusic/releases>，点击 **Draft a new release**：
   - Choose a tag：对应版本 tag（如 `v1.3.0`）；
   - Release title：与 tag 相同；
   - 正文：粘贴 `docs/RELEASE_NOTES_v1.3.0.md` 中的 Release Notes；
   - 附件：拖入 `packages/lgcscu-zmusic-<version>.zip`；
3. 点击 **Publish release**，确认 Assets 中可下载该 zip 且大小与本地一致。

## 5. 安装包内容核验

`packages/lgcscu-zmusic-1.3.0.zip` 应为以下结构（全部位于 zip 根目录，无多余 `.map` 或源码文件）：

```
lgcscu-zmusic-1.3.0.zip
├── app.json              # microAppId=lgcscu-zmusic, version=1.3.0, debug=false
├── main.js               # 组件入口（已构建）
├── icon.png              # 应用图标 240×240
├── sun-panel-logo.png    # Sun Panel Logo
└── locales/
    ├── zh-CN.json
    └── en-US.json
```

核验命令：

```bash
unzip -l packages/lgcscu-zmusic-1.3.0.zip
unzip -p packages/lgcscu-zmusic-1.3.0.zip app.json
```

## 6. 发布前检查清单

- [x] `config/app.config.js`、`app.json`、`package.json` 中版本均为 `1.3.0`，`microAppId` 均为 `lgcscu-zmusic`。
- [x] 已执行 `npm run lint`、`node build/build.js`、`npm run pack`。
- [x] `packages/lgcscu-zmusic-1.3.0.zip` 已生成且结构符合第 5 节。
- [x] 微应用商店已上传该 zip 与 4 张图集并提交审核。
- [x] GitHub 已推送 `main` 与 `v1.3.0` tag，Release 附件中存在 `lgcscu-zmusic-1.3.0.zip`。
- [x] 旧标识 `lgcscu-001` 的旧安装包、旧 Release 与旧 tag 已清理。
- [ ] 等待微应用商店审核结果。

## 7. 安装包校验值（v1.3.0）

- 文件：`packages/lgcscu-zmusic-1.3.0.zip`
- 大小：100849 字节
- SHA-256：`7c80f3f653e8754ac8375847cbcafa9db38de34d5b44a09c310b2f0e6d95c33c`
