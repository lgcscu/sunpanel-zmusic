# 发布与上架说明（v1.3.0）

本文档对照 Sun-Panel 官方开发文档（<https://doc.sun-panel.top/zh_cn/micro_app_dev/publish.html>）整理，用于：

1. 在 **Sun-Panel 微应用商店** 上传安装包并填写上架信息；
2. 在 **GitHub** 上传源码并发布带 zip 安装包的 Release。

> 本次发布已完成应用标识与打包规范修正，**本地已重新打包**；GitHub 推送与商店提审由发布者确认后执行。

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

## 4. GitHub 上传与 Release

### 4.1 已完成的修复

`build/pack.js` 原先默认 `packages/` 目录已存在；GitHub Actions 在干净检出环境中执行 `npm run pack` 时会因目录不存在而打包失败，导致 Release 只有自动生成的源码压缩包、没有 `lgcscu-*.zip` 安装包附件。现已补充自动创建 `packages/` 目录，并把 Actions 产物名更新为 `lgcscu-zmusic-package`。

### 4.2 推送源码并创建带 zip 的 Release（推荐，自动）

在 `github-upload/` 仓库执行（或由发布者确认后执行）：

```bash
git add .
git commit -m "release: v1.3.0 规范应用标识为 lgcscu-zmusic 并修复 CI 打包"
git tag v1.3.0
git push origin main
git push origin v1.3.0
```

推送 tag 后，`.github/workflows/build.yml` 会自动：

1. `npm ci` → `npm run lint` → 校验图集尺寸与大小；
2. `npm run pack` 生成 `packages/lgcscu-zmusic-1.3.0.zip`；
3. 上传构建产物，并由 `softprops/action-gh-release` 创建 `v1.3.0` Release 并附带该 zip。

完成后在仓库 **Releases → v1.3.0 → Assets** 确认存在 `lgcscu-zmusic-1.3.0.zip`。

### 4.3 手动上传 Release 附件（若 Actions 不可用）

1. 打开 <https://github.com/lgcscu/sunpanel-zmusic/releases>，删除或保留旧 Release（旧 `zmusic` / `v1.1.0` / `v1.2.0` 均未包含安装包，建议下架旧版本避免混淆）。
2. 点击 **Draft a new release**：
   - Choose a tag：`v1.3.0`（如不存在则新建）；
   - Release title：`v1.3.0`；
   - 正文：粘贴 `docs/RELEASE_NOTES_v1.3.0.md` 中的 Release Notes；
   - 附件：拖入 `packages/lgcscu-zmusic-1.3.0.zip`；
3. 点击 **Publish release**，确认页面上可直接下载 `lgcscu-zmusic-1.3.0.zip`。

### 4.4 旧版本清理建议

- 旧 Release `zmusic` 仅包含 `lgcscu-001-1.0.0.zip`，`v1.1.0`、`v1.2.0` 只有源码压缩包，建议在 GitHub 上手动作废或删除，避免用户下载到旧标识安装包。
- 旧 tag `v1.2.0` 指向旧提交，不要复用；新版本统一使用 `v1.3.0`。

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

- [ ] `config/app.config.js`、`app.json`、`package.json` 中版本均为 `1.3.0`，`microAppId` 均为 `lgcscu-zmusic`。
- [ ] 已执行 `npm run lint`、`node build/build.js`、`npm run pack`。
- [ ] `packages/lgcscu-zmusic-1.3.0.zip` 已生成且结构符合第 5 节。
- [ ] 微应用商店上传该 zip、填写第 3 节信息、上传 4 张图集。
- [ ] GitHub 推送 `main` 与 `v1.3.0` tag，Release 附件中存在 `lgcscu-zmusic-1.3.0.zip`。
- [ ] 旧标识 `lgcscu-001` 的旧安装包与旧 Release 已清理或标注废弃。

## 7. 安装包校验值（v1.3.0）

- 文件：`packages/lgcscu-zmusic-1.3.0.zip`
- 大小：100849 字节
- SHA-256：`7c80f3f653e8754ac8375847cbcafa9db38de34d5b44a09c310b2f0e6d95c33c`
