import type { GameState } from './types'

export const GAME_STATE_STORAGE_KEY = 'incremental-programming-game.state'

// Bump this whenever the persisted GameState shape changes in a
// non-backwards-compatible way. Older saves are then ignored on load.
const GAME_STATE_STORAGE_VERSION = 1

type StoredGameState = {
  version: number
  state: GameState
}

// Runtime fields are wiped on load: in-flight balls, queued steps, timers and
// per-run stats are tied to the current tick of the game loop and would leave
// the engine in a half-finished state if restored verbatim.
function sanitizeLoadedState(state: GameState): GameState {
  return {
    ...state,
    isRunning: false,
    queuedSteps: [],
    activeBalls: [],
    activeLineNumber: null,
    nextSpawnAt: null,
    lastFeederSpawnAt: 0,
    currentRunFeatureUsage: null,
    currentRunStats: null,
    autoRunEnabled: false,
  }
}

// Shape-check the critical fields on a loaded state. A localStorage entry can
// be hand-edited, truncated, or written by an older version that we forgot to
// bump GAME_STATE_STORAGE_VERSION for. If anything load-bearing is missing or
// has the wrong type we drop the save and fall back to a fresh state instead
// of letting the engine crash on the next render.
function isValidLoadedState(state: unknown): state is GameState {
  if (state === null || typeof state !== 'object') {
    return false
  }
  const s = state as Record<string, unknown>
  return (
    typeof s.score === 'number' &&
    typeof s.unlocks === 'object' &&
    s.unlocks !== null &&
    typeof s.programSource === 'string' &&
    typeof s.helperProgramSource === 'string' &&
    Array.isArray(s.learnedTopicIds) &&
    Array.isArray(s.masteredTopicIds) &&
    Array.isArray(s.solvedTaskIds) &&
    Array.isArray(s.ballQueue) &&
    Array.isArray(s.supportUpgradeIds) &&
    Array.isArray(s.feedEntries) &&
    typeof s.ballQueueCursor === 'number' &&
    typeof s.topicPhase === 'number' &&
    typeof s.topicStage === 'string' &&
    typeof s.topicMeter === 'number' &&
    typeof s.topicMeterGoal === 'number' &&
    typeof s.checkpointIndex === 'number' &&
    typeof s.onboardingPhase === 'number' &&
    (s.currentTopicId === null || typeof s.currentTopicId === 'string')
  )
}

export function loadGameState(fallback: GameState): GameState {
  if (typeof window === 'undefined') {
    return fallback
  }

  try {
    const raw = window.localStorage.getItem(GAME_STATE_STORAGE_KEY)
    if (raw === null) {
      return fallback
    }

    const parsed = JSON.parse(raw) as StoredGameState
    if (
      parsed === null ||
      typeof parsed !== 'object' ||
      parsed.version !== GAME_STATE_STORAGE_VERSION ||
      !isValidLoadedState(parsed.state)
    ) {
      return fallback
    }

    return sanitizeLoadedState(parsed.state)
  } catch {
    return fallback
  }
}

export function saveGameState(state: GameState): void {
  if (typeof window === 'undefined') {
    return
  }

  try {
    const stored: StoredGameState = {
      version: GAME_STATE_STORAGE_VERSION,
      state,
    }
    window.localStorage.setItem(
      GAME_STATE_STORAGE_KEY,
      JSON.stringify(stored),
    )
  } catch {
    // Quota exceeded or serialization error: drop the save silently. The next
    // tick will retry; losing one auto-save is preferable to crashing the app.
  }
}

export function clearGameState(): void {
  if (typeof window === 'undefined') {
    return
  }

  try {
    window.localStorage.removeItem(GAME_STATE_STORAGE_KEY)
  } catch {
    // ignore
  }
}
