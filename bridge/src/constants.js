// 协议常量与机型白名单，参考 songloft-plugin-miot / lxserver（Apache-2.0）与 miservice 的公开实现
export const ACCOUNT_BASE_URL = 'https://account.xiaomi.com'
export const MINA_API_BASE_URL = 'https://api2.mina.mi.com'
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
export const STREAM_TOKEN_TTL_MS = 30 * 60 * 1000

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
