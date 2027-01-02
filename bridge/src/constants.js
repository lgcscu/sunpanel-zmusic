// 协议常量与机型白名单，参考 songloft-plugin-miot / lxserver（Apache-2.0）与 miservice 的公开实现
export const ACCOUNT_BASE_URL = process.env.ZMUSIC_ACCOUNT_BASE || 'https://account.xiaomi.com'
export const MINA_API_BASE_URL = process.env.ZMUSIC_MINA_BASE || 'https://api2.mina.mi.com'
export const MINA_SID = 'micoapi'
export const QR_LOGIN_SID = 'mijia'
export const USER_AGENT_TEMPLATE = 'Android-7.1.1-1.0.0-ONEPLUS A3010-136-%s APP/xiaomi.smarthome APPV/62830'
export const DEFAULT_HTTP_TIMEOUT = 20000
export const QR_POLL_TIMEOUT = 25000
export const QR_MAX_POLL_COUNT = 40
export const SERVICE_TOKEN_VALID_HOURS = 12
export const TOKEN_REFRESH_THRESHOLD_HOURS = 3
export const DEFAULT_MUSIC_AUDIO_ID = '1732418460076477549'
export const MUSIC_CP_ID = '355454500'

// 流地址令牌：签名只含 id，过期时间保存在桥接本地并滑动续期（每次合法请求续到 6 小时后）
export const STREAM_TOKEN_TTL_MS = Number(process.env.ZMUSIC_STREAM_TTL_MS) || 6 * 60 * 60 * 1000
// 同一设备连续两条云端指令的最小间隔与随机抖动，避免高频请求被小米侧判定异常
export const DEFAULT_COMMAND_GAP_MS = 380
export const DEFAULT_COMMAND_JITTER_MS = 120
// serviceToken 主动续期失败后的冷却时间，避免循环重试
export const TOKEN_REFRESH_COOLDOWN_MS = 60 * 1000

// 会话轮询节奏
export const SESSION_POLL_PLAYING_MS = 3000
export const SESSION_POLL_PAUSED_MS = 8000
export const SESSION_POLL_PAUSED_WINDOW_MS = 60 * 1000
export const SESSION_POLL_FAST_MS = 1200
export const SESSION_POLL_VERIFY_MS = 1000
// 云端错误退避：5 秒 → 15 秒 → 60 秒 → 5 分钟（最后一档同时视为熔断窗口）
export const SESSION_BACKOFF_MS = [5000, 15000, 60000, 300000]
export const SESSION_MAX_QUEUE = 500
export const SESSION_CAST_GRACE_MS = 8000
// 资源与风控上限
export const MAX_STREAM_ITEMS = 500
export const MAX_CONCURRENT_STREAMS = 96
export const MAX_SESSION_BYTES = 256 * 1024
export const MAX_SESSION_IDLE_MS = 24 * 60 * 60 * 1000
export const MAX_ADVANCE_RETRIES = 3
export const AUTH_CACHE_TTL_MS = 5 * 60 * 1000
export const UPSTREAM_IDLE_TIMEOUT_MS = 120_000
export const UPSTREAM_TOTAL_TIMEOUT_MS = 30 * 60 * 1000
export const MAX_BODY_DRAIN_MS = 1000
export const MAX_BODY_DRAIN_BYTES = 2 * 1024 * 1024
// 旧版无盐 sha256 管理口令哈希的兼容截止日期（过期后必须升级为 scrypt）
export const LEGACY_HASH_UPGRADE_DEADLINE = '2027-07-01'

// slice-ffmpeg：支持按需切片（ffmpeg 按时间点产出片段，见 stream.js）；缺 ffmpeg 时不带此能力
export const BRIDGE_FEATURES = ['session-v1', 'stream-v2', 'slice-ffmpeg']

// 必须走 player_play_music 的机型，否则部分固件出现「灯亮无声」
export const DEFAULT_MUSIC_API_MODELS = [
  'X08C', 'X08E', 'X8F', 'X4B', 'LX05', 'OH11', 'OH2', 'OH2P', 'X6A',
  'LX04', 'L05B', 'L05C', 'LX06', 'L06A', 'X08A', 'X10A', 'L15A', 'L16A', 'L17A',
]

export function needUseMusicApi(hardware = '', disabledModels = []) {
  const model = String(hardware || '').trim().toUpperCase()
  if (!model) return false
  if (Array.isArray(disabledModels) && disabledModels.includes(model)) return false
  return DEFAULT_MUSIC_API_MODELS.includes(model)
}

export function formatUserAgent(deviceId) {
  return USER_AGENT_TEMPLATE.replace('%s', String(deviceId || ''))
}

export function generateRequestId() {
  return `app_ios_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`
}
