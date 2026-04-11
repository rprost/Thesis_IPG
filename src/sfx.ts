/**
 * Procedural sound effects via Web Audio API.
 * No external audio files -- all sounds are generated programmatically.
 */

let ctx: AudioContext | null = null

function getContext(): AudioContext {
  if (ctx === null) {
    ctx = new AudioContext()
  }
  if (ctx.state === 'suspended') {
    ctx.resume()
  }
  return ctx
}

function sfxBallDrop() {
  const ac = getContext()
  const osc = ac.createOscillator()
  const gain = ac.createGain()

  osc.type = 'sine'
  osc.frequency.setValueAtTime(520, ac.currentTime)
  osc.frequency.exponentialRampToValueAtTime(280, ac.currentTime + 0.12)
  gain.gain.setValueAtTime(0.12, ac.currentTime)
  gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.15)

  osc.connect(gain)
  gain.connect(ac.destination)
  osc.start(ac.currentTime)
  osc.stop(ac.currentTime + 0.15)
}

function sfxPortalSplit() {
  const ac = getContext()
  const osc = ac.createOscillator()
  const gain = ac.createGain()

  osc.type = 'sawtooth'
  osc.frequency.setValueAtTime(300, ac.currentTime)
  osc.frequency.exponentialRampToValueAtTime(900, ac.currentTime + 0.15)
  gain.gain.setValueAtTime(0.06, ac.currentTime)
  gain.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.2)

  osc.connect(gain)
  gain.connect(ac.destination)
  osc.start(ac.currentTime)
  osc.stop(ac.currentTime + 0.2)
}

function sfxTaskCorrect() {
  const ac = getContext()
  const now = ac.currentTime
  for (let i = 0; i < 3; i++) {
    const osc = ac.createOscillator()
    const gain = ac.createGain()
    osc.type = 'sine'
    osc.frequency.value = 523 + i * 130 // C5, D#5, G5
    gain.gain.setValueAtTime(0.1, now + i * 0.08)
    gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.2)
    osc.connect(gain)
    gain.connect(ac.destination)
    osc.start(now + i * 0.08)
    osc.stop(now + i * 0.08 + 0.2)
  }
}

function sfxTaskWrong() {
  const ac = getContext()
  const now = ac.currentTime
  for (let i = 0; i < 2; i++) {
    const osc = ac.createOscillator()
    const gain = ac.createGain()
    osc.type = 'sine'
    osc.frequency.value = 370 - i * 60 // descending
    gain.gain.setValueAtTime(0.1, now + i * 0.1)
    gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.1 + 0.18)
    osc.connect(gain)
    gain.connect(ac.destination)
    osc.start(now + i * 0.1)
    osc.stop(now + i * 0.1 + 0.18)
  }
}

let _muted = false

export function isMuted(): boolean {
  return _muted
}

export function setMuted(muted: boolean) {
  _muted = muted
}

/** Wrap every sfx call through this to respect mute */
export const sfx = {
  ballDrop() {
    if (!_muted) sfxBallDrop()
  },
  portalSplit() {
    if (!_muted) sfxPortalSplit()
  },
  taskCorrect() {
    if (!_muted) sfxTaskCorrect()
  },
  taskWrong() {
    if (!_muted) sfxTaskWrong()
  },
}
