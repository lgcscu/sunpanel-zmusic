// 测试用伪 ffmpeg：实现桥接用到的 `-version` 探测与「按策略输出到 stdout」两种调用，
// 用于在没有真实 ffmpeg 的环境里验证切片能力协商、策略回退、首字节超时与流结束通知。
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'

export function parseFakeFfmpegArgs(args = []) {
  const out = { url: '', start: null, len: null, codec: '', format: '' }
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]
    if (a === '-ss') out.start = Number(args[(i += 1)])
    else if (a === '-t') out.len = Number(args[(i += 1)])
    else if (a === '-i') out.url = String(args[(i += 1)])
    else if (a === '-c:a') out.codec = String(args[(i += 1)])
    else if (a === '-f') out.format = String(args[(i += 1)])
  }
  let strategy = ''
  if (out.format === 'flac') strategy = out.codec === 'copy' ? 'copy-flac' : 'flac'
  else if (out.format === 'mp3') strategy = out.codec === 'copy' ? 'copy-mp3' : 'mp3'
  return { args: [...args], url: out.url, start: out.start, len: out.len, strategy }
}

/**
 * @param options { version?: boolean, fail?: string[], silent?: string[], output?: Buffer, bytesPerSecond?: number, exitCode?: number }
 *   bytesPerSecond > 0 时按切片时长产出等量字节（与假音箱的 byteRate 配合，模拟「片长 = 播放时长」）
 */
export function createFakeFfmpeg(options = {}) {
  const state = {
    calls: [],
    versionCalls: 0,
    version: options.version !== false,
    fail: new Set(options.fail || []),
    silent: new Set(options.silent || []),
    output: options.output || Buffer.from('fLaCfAkE-aUdIo'),
    bytesPerSecond: Number(options.bytesPerSecond) || 0,
    exitCode: Number.isFinite(options.exitCode) ? options.exitCode : 0,
  }
  function spawn(file, args = []) {
    const proc = new EventEmitter()
    if (args[0] === '-version') {
      state.versionCalls += 1
      proc.kill = () => {}
      queueMicrotask(() => {
        const code = state.version ? 0 : 1
        proc.emit('exit', code, null)
        proc.emit('close', code, null)
      })
      return proc
    }
    const parsed = parseFakeFfmpegArgs(args)
    parsed.file = file
    parsed.killed = false
    state.calls.push(parsed)
    proc.stdout = new PassThrough()
    proc.stderr = new PassThrough()
    proc.stdout.on('error', () => {})
    proc.stderr.on('error', () => {})
    let closed = false
    const close = (code, signal = null) => {
      if (closed) return
      closed = true
      proc.emit('exit', code, signal)
      proc.emit('close', code, signal)
    }
    proc.kill = (signal) => {
      parsed.killed = true
      proc.stdout.end()
      queueMicrotask(() => close(null, signal || 'SIGKILL'))
    }
    if (state.fail.has(parsed.strategy)) {
      queueMicrotask(() => {
        proc.stderr.write(`[fake-ffmpeg] ${parsed.strategy} unsupported`)
        proc.stderr.end()
        proc.stdout.end()
        close(1)
      })
      return proc
    }
    if (state.silent.has(parsed.strategy)) {
      // 既不输出也不退出：用来验证首字节超时后切换下一策略
      return proc
    }
    const payload = state.bytesPerSecond > 0 && parsed.len > 0
      ? Buffer.alloc(Math.max(1, Math.round(parsed.len * state.bytesPerSecond)), 0x5a)
      : state.output
    const half = Math.max(1, Math.floor(payload.length / 2))
    setTimeout(() => {
      if (closed) return
      proc.stdout.write(payload.subarray(0, half))
      setTimeout(() => {
        if (closed) return
        proc.stdout.write(payload.subarray(half))
        proc.stdout.end()
        close(state.exitCode)
      }, 5)
    }, 5)
    return proc
  }
  return { state, spawn }
}
