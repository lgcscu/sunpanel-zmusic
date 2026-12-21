# GitHub 上传与 Sun-Panel 上架说明

本文档用于把本项目发布到 GitHub，并填写 Sun-Panel V2 微应用上架表单。

## 1. 准备 GitHub 仓库

1. 在 GitHub 新建一个公开仓库，建议名称：`sunpanel-zmusic`。
2. 将本项目目录初始化/关联到你的仓库。当前目录是从官方模板克隆而来，如需保留模板历史，可直接更换远端：

   ```bash
   git remote set-url origin https://github.com/<USER>/sunpanel-zmusic.git
   git add .
   git commit -m "feat: initial release of 极音乐 micro app"
   git branch -M main
   git push -u origin main
   ```

3. 如果需要完全干净的提交历史，可先备份项目，再删除 `.git` 目录后重新执行：

   ```bash
   git init
   git add .
   git commit -m "feat: initial release of 极音乐 micro app"
   git branch -M main
   git remote add origin https://github.com/<USER>/sunpanel-zmusic.git
   git push -u origin main
   ```

   > 请把 `<USER>` 替换为你的 GitHub 用户名，并检查 `config/app.config.js` 中的 `author` 与 `microAppId` 是否符合你的发布规划。

4. 打版本标签并推送，GitHub Actions 会自动构建并创建 Release：

   ```bash
   git tag v1.1.0
   git push origin v1.1.0
   ```

5. 在 Actions 运行完成后，进入仓库 **Releases** 页面，确认 `lgcscu-001-1.1.0.zip` 已作为附件上传。

## 2. Sun-Panel 应用商店表单填写

| 表单项 | 建议填写 |
| --- | --- |
| 应用名称 | 极音乐 |
| 所属分类 | 影音 |
| 收费方式 | 免费 |
| 三方内购 | 不含 |
| 开源仓库地址 | `https://github.com/<USER>/sunpanel-zmusic` |
| 反馈方式 | `https://github.com/lgcscu/sunpanel-zmusic/issues`（如为他人代发布，请改为你的联系方式） |
| 应用图集 | 上传 `docs/screenshots/` 下的 4 张 PNG |
| 安装包 | 上传 GitHub Release 中的 `lgcscu-001-1.1.0.zip`，或 `packages/lgcscu-001-1.1.0.zip` |

## 3. 应用图集规格

已生成 4 张应用图集，均为 **4:3 比例、1600×1200 PNG、单张小于 2MB**：

| 文件 | 内容 |
| --- | --- |
| `docs/screenshots/01-library.png` | 音乐库主页：最近添加、去外框专辑、播放模式与定时停止 |
| `docs/screenshots/02-widget.png` | 正在播放小部件：三种封面样式、唱针曲目清单、歌词与悬停控制 |
| `docs/screenshots/03-config.png` | 连接配置页（封面样式与歌词选项）与透明壁纸主题适配 |
| `docs/screenshots/04-overview.png` | 功能总览：曲库、播放、小部件、歌词、定时停止、隐私 |

## 4. 权限声明自查

Sun-Panel 官方注意事项要求：准确声明权限、network 权限必须配 `networkDomains`、使用 iframe 必须声明 `iframe`。本项目核对结果如下：

| 注意事项 | 本项目情况 | 结论 |
| --- | --- | --- |
| 准确声明所需权限 | `permissions: ['network', 'dataNode']`。代码实际只使用 `api.network.request`、`api.dataNode.user.getByKey/setByKey`；`api.window.open` 与 `api.widget.save` 属于基础 API，不在权限列表中。未使用 `systemMonitor`。 | 符合 |
| network 配 `networkDomains` | 已配置 `networkDomains: ['*']`。由于每个用户的极音乐服务地址（内网 IP / DDNS / 端口）不同，无法在通用版中枚举固定域名。 | 形式上符合；`*` 为宽松白名单，建议提交备注中说明原因 |
| 使用 iframe 声明 `iframe` | 源码与构建产物均未使用 iframe，因此未声明 `iframe` 权限。 | 符合 |

> 如果审核方不接受 `*` 通配符，可改用 `ZMUSIC_HOSTS` 打包固定域名，但这会使应用只能连接指定地址，不适合通用上架。

## 5. 发布前检查清单

- [ ] `config/app.config.js` 中的 `author`、`microAppId`、`version` 已确认。
- [ ] `README.md` 中的 Releases 链接可正常打开。
- [ ] GitHub Actions 构建通过，Release 中包含 zip 包。
- [ ] 应用图集 4 张图片均可正常显示，且符合 4:3 / <2MB 要求。
- [ ] 反馈邮箱填写正确。
- [ ] 如修改了 `microAppId` 或 `version`，已重新执行 `npm run pack` 并上传最新 zip。
