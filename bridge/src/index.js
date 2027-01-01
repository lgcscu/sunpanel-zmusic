import fs from 'node:fs'
import path from 'node:path'
import { Store } from './store.js'
import { createServer } from './server.js'

const port = Number(process.env.PORT || 8099)
const dataDir = process.env.DATA_DIR || path.resolve(process.cwd(), 'data')
const store = new Store(dataDir)
const { server } = createServer({ store })

server.listen(port, '0.0.0.0', () => {
  console.log(`[zmusic-bridge] 已启动，端口 ${port}（仅允许局域网来源）`)
  console.log(`[zmusic-bridge] 管理地址：http://<本机局域网IP>:${port}/`)
  if (store.initialAdminToken) {
    // 首次随机口令不打印 stdout，避免长期留存于容器日志；仅落盘到 0600 文件供一次性读取
    const tokenFile = path.join(dataDir, 'first-admin-token.txt')
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
    fs.writeFileSync(tokenFile, `${store.initialAdminToken}\n`, { mode: 0o600, encoding: 'utf8' })
    fs.chmodSync(tokenFile, 0o600)
    console.log(`[zmusic-bridge] 首次管理口令已写入 ${tokenFile}（权限 0600），请读取后妥善保存并删除该文件`)
    console.log('[zmusic-bridge] 后续可通过环境变量 ADMIN_TOKEN 指定自己的强口令')
  }
})

function shutdown() {
  server.close(() => process.exit(0))
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
