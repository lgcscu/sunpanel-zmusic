# 极音乐 Sun-Panel 微应用

![Sun-Panel V2](https://img.shields.io/badge/Sun--Panel-V2-orange)
![Subsonic](https://img.shields.io/badge/Subsonic-compatible-green)
![License](https://img.shields.io/badge/license-MIT-blue)

在 Sun-Panel V2 中浏览和播放极空间 NAS 上的「极音乐」曲库。应用通过极音乐官方开放的 **Subsonic 媒体库服务**读取数据，不依赖私有接口。

## 功能

- **正在播放卡片**：支持 `1×1 / 1×2 / 2×1 / 2×2 / 2×4 / 4×4 / 1×full` 七种尺寸，展示封面、歌名、歌手、进度与播放控制。
- **音乐库主页面**：最近添加、所有专辑、歌手、歌单、搜索；支持专辑详情、播放全部、加入队列。
- **统一播放器**：卡片与主页面共享同一个 `<audio>` 实例，支持上一首/下一首、进度、音量、循环与随机。
- **深色模式与多语言**：跟随 Sun-Panel 主题，内置简体中文与英文语言包。
- **账号隔离的连接配置**：连接信息保存在当前账号的私有数据节点，不会写入全局配置。

## 预览

| 音乐库主页 | 正在播放小部件 |
| --- | --- |
| ![音乐库主页](docs/screenshots/01-library.png) | ![正在播放小部件](docs/screenshots/02-widget.png) |

| 连接配置 | 功能总览 |
| --- | --- |
| ![连接配置](docs/screenshots/03-config.png) | ![功能总览](docs/screenshots/04-overview.png) |

> 以上图片同时可用于 Sun-Panel 应用商店「应用图集」上传，均为 4:3 比例、1600×1200 PNG。

## 前置条件

1. Sun-Panel V2（支持微应用）。
2. 极空间 NAS 上已安装「极音乐」，并开启 **媒体库服务（Subsonic）**：
   - 打开极音乐 → 左下角「设置」→「媒体库服务器」；
   - 开启服务并单独创建一个媒体库账号密码（**不是**极空间登录账号）；
   - 默认端口 `8025`，记下服务地址。
3. Node.js >= 18.20（仅开发/打包时需要）。

## 安装

### 方式一：导入现成安装包

1. 前往本项目 [Releases](../../releases) 下载 `lgcscu-001-<version>.zip`。
2. 在 Sun-Panel 中导入该 zip，或通过应用商店安装。
3. 添加「极音乐 · 正在播放」小部件，或从主页面打开「设置」。

### 方式二：从源码打包

```bash
npm install
npm run pack
```

产物位于 `packages/lgcscu-001-<version>.zip`。

### 方式三：开发预览

```bash
npm install
npm run dev
```

启动后复制终端给出的入口文件地址，在 Sun-Panel 中导入微应用即可预览。

## 应用内配置

| 配置项 | 说明 |
| --- | --- |
| 服务地址（后端可达） | 例如 `http://192.168.1.10:8025`。Sun-Panel 后端通过平台网络透传访问该地址，用于曲库 JSON 接口。 |
| 播放地址（浏览器可达） | 外网使用时填写 DDNS / 反向代理地址，如 `https://music.example.com`；留空则与服务地址相同。音频流和封面由浏览器直接加载。 |
| 媒体库账号 / 密码 | 极音乐媒体库服务的专用账号密码。 |

点击「测试连接」验证，保存后即可使用。

> 内外网环境提示：如果 Sun-Panel 在 NAS 内网而浏览器在外网，请务必填写「播放地址」，否则音频和封面无法加载（JSON 接口走后端透传不受影响）。

## 隐私与安全

- 账号和密码只保存在 Sun-Panel 当前登录账号的私有数据节点 `config.zmusic` 中（`scope: user`、`isPublic: false`）。
- 请求认证使用 Subsonic token `md5(password + salt)`，网络中不会传输明文密码。
- 曲库 JSON 请求统一走平台 `spCtx.api.network.request` 后端透传；音频与封面由浏览器直连用户自己填写的播放地址。
- 应用不连接任何第三方服务，不收集、不上传用户数据。

## 技术说明

- **组件**：`zmusic-config`（配置页）、`zmusic-main`（主页面）、`zmusic-now-playing`（小部件），共 3 个，符合官方文档建议上限。
- **网络白名单**：由于每个用户的 NAS 地址不同，默认声明 `networkDomains: ['*']`。如需收紧，打包时指定：

  ```bash
  ZMUSIC_HOSTS="192.168.1.10,192.168.1.10:8025,music.example.com" npm run pack
  ```

  平台按 host（含端口）精确匹配，因此 `IP` 与 `IP:端口` 需要同时列出。

- **目录结构**：

  ```text
  .
  ├── config/                 # 应用与组件配置
  ├── src/
  │   ├── components/         # 三个 Web Component
  │   └── lib/                # Subsonic 客户端与播放器
  ├── locales/                # 中英文语言包
  ├── public/                 # 图标
  ├── docs/screenshots/       # 应用图集
  └── packages/               # 打包产物（构建生成）
  ```

## 已知限制

- 音频与封面是二进制资源，必须由浏览器直接访问「播放地址」；如果浏览器无法访问该地址，曲库列表仍可浏览，但无法播放/显示封面。
- Subsonic 服务的歌单写入接口（创建/修改歌单）未实现，本应用只读取现有歌单。
- 极音乐 Subsonic 实现若未开放某些接口（如 `getArtists`），对应标签页会显示错误提示，不影响其他功能。
- 若 Sun-Panel 版本较旧，`window.close()` 可能不可用；配置保存后手动关闭窗口即可，不影响配置生效。

## 常用命令

```bash
npm run dev        # 开发预览
npm run build      # 构建
npm run pack       # 打包正式版
npm run pack:test  # 打包测试版
npm run lint       # 代码检查
npm run clean      # 清理构建产物
```

## 许可证与鸣谢

- 源代码采用 [MIT License](LICENSE)。
- 应用图标为极音乐官方图标，版权归极空间所有，仅用于标识本应用的兼容对象；详见 [NOTICE](NOTICE)。
- 开发基于 [Sun-Panel 微应用模板](https://github.com/Sun-Panel/microapp-hello-world) 与 [Subsonic API](http://www.subsonic.org/pages/api.jsp)。
