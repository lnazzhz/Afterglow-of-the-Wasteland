/**
 * 音效：全部用 WebAudio 现场合成，不带任何音频文件。
 *
 * 一台老终端该有的声音：短促的哔哔声、打字的嗒嗒声、扫频的电流声。
 * 用户第一次交互之后才能出声（浏览器的自动播放限制），所以在 settings 里
 * 保存开关，并且第一次点击时 lazily 创建 AudioContext。
 */

let ctx: AudioContext | null = null
let enabled = false

export function setSoundEnabled(on: boolean): void {
  enabled = on
}

export function soundEnabled(): boolean {
  return enabled
}

/** 浏览器要求用户先交互过才能播放。第一次点击时调用它 */
export function primeAudio(): void {
  if (ctx) {
    void ctx.resume()
    return
  }
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (Ctor) ctx = new Ctor()
  } catch {
    ctx = null
  }
}

function tone(freq: number, durationMs: number, type: OscillatorType, gain: number): void {
  if (!enabled || !ctx) return
  const osc = ctx.createOscillator()
  const vol = ctx.createGain()
  osc.type = type
  osc.frequency.value = freq
  vol.gain.value = gain
  vol.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + durationMs / 1000)
  osc.connect(vol).connect(ctx.destination)
  osc.start()
  osc.stop(ctx.currentTime + durationMs / 1000)
}

/** 普通确认 / 点击 */
export function beep(): void {
  tone(880, 60, 'square', 0.04)
}

/** 有好事发生：拾荒拿到东西、任务完成 */
export function blipGood(): void {
  tone(1240, 70, 'square', 0.05)
  setTimeout(() => tone(1860, 60, 'square', 0.04), 70)
}

/** 出事了：灾变、卡点告警 */
export function blipBad(): void {
  tone(220, 140, 'sawtooth', 0.05)
}

/** 战报的每一行：打字声 */
export function tickLine(): void {
  tone(1600, 22, 'square', 0.02)
}

/** 战斗胜利 */
export function fanfare(): void {
  tone(660, 90, 'square', 0.05)
  setTimeout(() => tone(880, 90, 'square', 0.05), 90)
  setTimeout(() => tone(1320, 160, 'square', 0.05), 180)
}

/** 战败 */
export function powerDown(): void {
  tone(440, 180, 'sawtooth', 0.05)
  setTimeout(() => tone(220, 320, 'sawtooth', 0.05), 160)
}

/** 换日（新的一天开始的电流声） */
export function dayChime(): void {
  tone(520, 120, 'triangle', 0.04)
}
