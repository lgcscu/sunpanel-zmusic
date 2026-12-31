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
    console.log(`[zmusic-bridge] 首次管理口令：${store.initialAdminToken}`)
    console.log('[zmusic-bridge] 请妥善保存；后续可通过环境变量 ADMIN_TOKEN 指定')
  }
})

function shutdown() {
  server.close(() => process.exit(0))
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
