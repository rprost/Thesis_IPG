import type {
  BallType,
  FeedEntry,
  FeedEntryType,
  GameState,
  GameTask,
  GameView,
  ProgramFeatureUsage,
  RunStats,
  ScoreBreakdownLine,
  SupportUpgradeId,
  TaskTopicId,
  TopicDefinition,
  WriteTaskResult,
  WriteValidation,
} from '../types'
import {
  BALL_CANCEL_DURATION_MS,
  BALL_FALL_DURATION_MS,
  BALL_SETTLE_HOLD_MS,
  BALL_SPAWN_INTERVAL_MS,
  DEFAULT_NEGATIVE_PENALTY,
  DEFAULT_CENTER_BONUS,
  DEFAULT_PORTAL_CHILD_COUNT,
  createBallQueue,
  createBallOutcome,
  createFeederBallOutcome,
  refillBallQueue,
  rollBonusMap,
  rollPortalSide,
} from './pachinko'
import {
  BASE_HELPER_LINE_LIMIT,
  INITIAL_HELPER_SOURCE,
  INITIAL_PROGRAM_SOURCE,
  parseProgram,
} from './program'
import { canOpenShop, canPurchaseShopNode, SHOP_NODES } from './shop'

const FEED_LIMIT = 8

type FeedEntryInput = {
  type: FeedEntryType
  taskId?: string
  topicId?: TaskTopicId
  upgradeId?: SupportUpgradeId
}

function prependFeedEntries(
  state: GameState,
  entries: FeedEntryInput[],
): GameState {
  let nextFeedEntryId = state.nextFeedEntryId
  let feedEntries = state.feedEntries

  for (const entry of entries) {
    const nextEntry: FeedEntry = {
      id: nextFeedEntryId,
      ...entry,
    }
    nextFeedEntryId += 1
    feedEntries = [nextEntry, ...feedEntries].slice(0, FEED_LIMIT)
  }

  return {
    ...state,
    feedEntries,
    nextFeedEntryId,
  }
}

function getTopicById(
  topics: TopicDefinition[],
  topicId: TaskTopicId | null,
): TopicDefinition | null {
  if (topicId === null) {
    return null
  }

  return topics.find((topic) => topic.id === topicId) ?? null
}

function getNextTopic(
  topics: TopicDefinition[],
  topicId: TaskTopicId,
): TopicDefinition | null {
  const topicIndex = topics.findIndex((topic) => topic.id === topicId)

  if (topicIndex === -1) {
    return null
  }

  return topics[topicIndex + 1] ?? null
}

function getEvaluationContext(state: GameState) {
  const nextBall = state.ballQueue[state.ballQueueCursor] ?? 'portal'

  return {
    ...(state.learnedTopicIds.includes('variables')
      ? {
          portal_side: state.moduleStates.board.portalSide,
        }
      : {}),
    ...(state.learnedTopicIds.includes('conditions')
      ? {
          next_ball:
            nextBall === 'center' ? 2 : nextBall === 'negative' ? 3 : 1,
          portal_ball: 1,
          center_ball: 2,
          negative_ball: 3,
        }
      : {}),
  }
}

function getListEvaluationContext(state: GameState): Record<string, number[]> {
  if (!state.learnedTopicIds.includes('lists')) {
    return {}
  }
  return {
    bonus_map: state.moduleStates.board.bonusMap,
  }
}

function createFeatureUsage(): ProgramFeatureUsage {
  return {
    usedVariables: false,
    usedChooseInput: false,
    usedIf: false,
    usedHelperCall: false,
    usedFor: false,
    usedLists: false,
  }
}

function createRunStats(featureUsage: ProgramFeatureUsage): RunStats {
  return {
    featureUsage,
    spawnedBalls: 0,
    programStepSpawnedCount: 0,
    resolvedBalls: 0,
    portalSplitCount: 0,
    skippedNegativeBallCount: 0,
    centerBallHitCount: 0,
    helperPositiveOutcomeCount: 0,
    positiveOutcomeCount: 0,
  }
}

function createInitialModuleState(): GameState['moduleStates'] {
  return {
    board: {
      portalSide: rollPortalSide(),
      bonusMap: rollBonusMap(),
    },
  }
}

function getCenterBonusValue(): number {
  return DEFAULT_CENTER_BONUS
}

function hasCenterBucketBonusUpgrade(state: GameState): boolean {
  return state.supportUpgradeIds.includes('center_bonus')
}

function hasPortalRelayUpgrade(state: GameState): boolean {
  return state.supportUpgradeIds.includes('portal_relay')
}

function hasDefaultFeederUpgrade(state: GameState): boolean {
  return state.supportUpgradeIds.includes('default_feeder')
}

function getPortalChildCount(state: GameState, ballType: BallType): number {
  const base = ballType === 'portal' ? DEFAULT_PORTAL_CHILD_COUNT : 2
  return base + (state.supportUpgradeIds.includes('portal_overcharge') ? 1 : 0)
}

function getRefilledQueue(state: GameState): GameState['ballQueue'] {
  return refillBallQueue(state.ballQueue, state.ballQueueCursor, {
    conditionsUnlocked: state.learnedTopicIds.includes('conditions'),
  })
}

function revalidatePrograms(state: GameState): GameState {
  const parsed = parseProgram(
    state.programSource,
    state.helperProgramSource,
    state.unlocks.lineCapacity,
    state.unlocks.helperLineCapacity,
    state.unlocks.allowedCommands,
    state.unlocks.unlockedConstructs,
    getEvaluationContext(state),
    state.ballQueue.slice(state.ballQueueCursor),
    getListEvaluationContext(state),
  )

  return {
    ...state,
    programValidation: parsed.mainValidation,
    helperProgramValidation: parsed.helperValidation,
  }
}

function markBallSettled(ball: GameState['activeBalls'][number], now: number) {
  return {
    ...ball,
    state: 'settled' as const,
    removeAt: now + BALL_SETTLE_HOLD_MS,
  }
}

function markBallCanceled(
  ball: GameState['activeBalls'][number],
  now: number,
  x: number,
  y: number,
) {
  return {
    ...ball,
    state: 'canceled' as const,
    cancelX: x,
    cancelY: y,
    removeAt: now + BALL_CANCEL_DURATION_MS,
  }
}

function createScoreBreakdown(
  ball: GameState['activeBalls'][number],
  total: number,
): ScoreBreakdownLine[] {
  const lines: ScoreBreakdownLine[] = [
    {
      kind: 'bucket',
      value: ball.basePoints,
    },
  ]

  if (ball.usedCenterBonus) {
    lines.push({
      kind: 'center_bonus',
      value: getCenterBonusValueFromBall(ball),
    })
  }

  if (ball.usedNegativePenalty) {
    lines.push({
      kind: 'negative_penalty',
      value: DEFAULT_NEGATIVE_PENALTY,
    })
  }

  lines.push({
    kind: 'total',
    value: total,
  })

  return lines
}

function getCenterBonusValueFromBall(ball: GameState['activeBalls'][number]): number {
  return ball.points - ball.basePoints
}

function spawnDueBalls(state: GameState, now: number): GameState {
  if (!state.isRunning || state.nextSpawnAt === null) {
    return state
  }

  let nextSpawnAt = state.nextSpawnAt
  let activeBalls = state.activeBalls
  let queuedSteps = state.queuedSteps
  let nextBallId = state.nextBallId
  let activeLineNumber = state.activeLineNumber
  let ballQueueCursor = state.ballQueueCursor
  let runStats = state.currentRunStats ?? createRunStats(createFeatureUsage())

  while (
    queuedSteps.length > 0 &&
    nextSpawnAt !== null &&
    nextSpawnAt <= now
  ) {
    const [step, ...remainingSteps] = queuedSteps

    if (step === undefined) {
      break
    }

    queuedSteps = remainingSteps
    activeLineNumber = step.lineNumber
    ballQueueCursor += 1

    if (step.type === 'skip_ball') {
      runStats = {
        ...runStats,
        skippedNegativeBallCount:
          runStats.skippedNegativeBallCount + (step.ballType === 'negative' ? 1 : 0),
      }
      nextSpawnAt += BALL_SPAWN_INTERVAL_MS
      continue
    }

    const outcome = createBallOutcome(
      step.aim,
      state.moduleStates.board.portalSide,
      step.ballType,
      {
        launchIndex: runStats.spawnedBalls,
        portalEnabled: state.learnedTopicIds.includes('variables'),
        portalDepth: 0,
        centerBonusValue: getCenterBonusValue(),
        hasPortalRelay: hasPortalRelayUpgrade(state),
        hasCenterBucketBonus: hasCenterBucketBonusUpgrade(state),
      },
    )
    const bonusMultiplier = getBonusMultiplier(state, step.aim)
    const activeBall = {
      id: nextBallId,
      lineNumber: step.lineNumber,
      aim: step.aim,
      source: step.source,
      ballType: step.ballType,
      spawnKind: 'direct' as const,
      portalDepth: 0,
      bucketIndex: outcome.bucketIndex,
      basePoints: Math.round(outcome.basePoints * bonusMultiplier),
      usedCenterBonus: outcome.usedCenterBonus,
      usedNegativePenalty: outcome.usedNegativePenalty,
      triggeredPortal: outcome.triggeredPortal,
      points: Math.round(outcome.points * bonusMultiplier),
      scoreBreakdown: [],
      path: outcome.path,
      spawnedAt: nextSpawnAt,
      settleAt: nextSpawnAt + BALL_FALL_DURATION_MS,
      removeAt: nextSpawnAt + BALL_FALL_DURATION_MS + BALL_SETTLE_HOLD_MS,
      state: 'falling' as const,
    }

    activeBalls = [...activeBalls, activeBall]
    nextBallId += 1
    nextSpawnAt += BALL_SPAWN_INTERVAL_MS
    runStats = {
      ...runStats,
      spawnedBalls: runStats.spawnedBalls + 1,
      programStepSpawnedCount: runStats.programStepSpawnedCount + 1,
    }
  }

  return {
    ...state,
    queuedSteps,
    activeBalls,
    nextBallId,
    ballQueueCursor,
    nextSpawnAt: queuedSteps.length === 0 ? null : nextSpawnAt,
    activeLineNumber,
    currentRunStats: runStats,
  }
}

function createPortalChildBall(
  state: GameState,
  parentBall: GameState['activeBalls'][number],
  ballId: number,
  spawnAt: number,
  launchIndex: number,
) {
  const childDepth = parentBall.portalDepth + 1
  const outcome = createBallOutcome(
    parentBall.aim,
    state.moduleStates.board.portalSide,
    parentBall.ballType,
    {
      launchIndex,
      portalEnabled: state.learnedTopicIds.includes('variables'),
      portalDepth: childDepth,
      centerBonusValue: getCenterBonusValue(),
      hasPortalRelay: hasPortalRelayUpgrade(state),
      hasCenterBucketBonus: hasCenterBucketBonusUpgrade(state),
    },
  )

  const bonusMultiplier = getBonusMultiplier(state, parentBall.aim)

  return {
    id: ballId,
    lineNumber: parentBall.lineNumber,
    aim: parentBall.aim,
    source: parentBall.source,
    ballType: parentBall.ballType,
    spawnKind: 'portal' as const,
    portalDepth: childDepth,
    bucketIndex: outcome.bucketIndex,
    basePoints: Math.round(outcome.basePoints * bonusMultiplier),
    usedCenterBonus: outcome.usedCenterBonus,
    usedNegativePenalty: outcome.usedNegativePenalty,
    triggeredPortal: outcome.triggeredPortal,
    points: Math.round(outcome.points * bonusMultiplier),
    scoreBreakdown: [],
    path: outcome.path,
    spawnedAt: spawnAt,
    settleAt: spawnAt + BALL_FALL_DURATION_MS,
    removeAt: spawnAt + BALL_FALL_DURATION_MS + BALL_SETTLE_HOLD_MS,
    state: 'falling' as const,
  }
}

function getBonusMultiplier(state: GameState, aim: number): number {
  if (!state.learnedTopicIds.includes('lists')) {
    return 1
  }
  const bonusMap = state.moduleStates.board.bonusMap
  const slot = Math.max(1, Math.min(3, aim)) - 1
  return bonusMap[slot] ?? 1
}

function settleBall(
  state: GameState,
  ball: GameState['activeBalls'][number],
  now: number,
): GameState {
  // Feeder balls drop passively from the default_feeder upgrade — they score
  // normally but MUST NOT touch currentRunStats, otherwise they would count
  // toward progression predicates and make the learning flow non-deterministic.
  // When the player is idle between runs, currentRunStats is null and we
  // preserve that null state for feeder balls.
  const isFeederBall = ball.source === 'feeder'
  const runStats = state.currentRunStats ?? createRunStats(createFeatureUsage())
  const didEarnPositiveOutcome = ball.usedCenterBonus || ball.triggeredPortal

  const nextRunStats: RunStats | null = isFeederBall
    ? state.currentRunStats
    : {
        ...runStats,
        resolvedBalls: runStats.resolvedBalls + 1,
        portalSplitCount: runStats.portalSplitCount + (ball.triggeredPortal ? 1 : 0),
        centerBallHitCount:
          runStats.centerBallHitCount + (ball.usedCenterBonus ? 1 : 0),
        helperPositiveOutcomeCount:
          runStats.helperPositiveOutcomeCount +
          (ball.source === 'helper' && didEarnPositiveOutcome ? 1 : 0),
        positiveOutcomeCount:
          runStats.positiveOutcomeCount + (didEarnPositiveOutcome ? 1 : 0),
      }

  if (ball.triggeredPortal) {
    // Feeder balls (ballType: 'default') never trigger portals, so
    // nextRunStats is always the updated-stats object here, never null.
    const portalRunStats = nextRunStats ?? runStats
    const portalNode = ball.path[ball.path.length - 1] ?? {
      x: ball.cancelX ?? 0,
      y: ball.cancelY ?? 0,
    }
    const childStart = now + 70
    const childCount = getPortalChildCount(state, ball.ballType)
    const childBalls = Array.from({ length: childCount }, (_, index) =>
      createPortalChildBall(
        state,
        ball,
        state.nextBallId + index,
        childStart + index * 120,
        portalRunStats.spawnedBalls + index,
      ),
    )

    return {
      ...state,
      currentRunStats: {
        ...portalRunStats,
        spawnedBalls: portalRunStats.spawnedBalls + childCount,
      },
      resolvedDropCount: state.resolvedDropCount + 1,
      lastPoints: 0,
      streak: 0,
      nextBallId: state.nextBallId + childCount,
      activeBalls: state.activeBalls.flatMap((entry) =>
        entry.id === ball.id
          ? [markBallCanceled(entry, now, portalNode.x, portalNode.y), ...childBalls]
          : [entry],
      ),
    }
  }

  const points = ball.points

  return {
    ...state,
    currentRunStats: nextRunStats,
    score: Math.max(0, state.score + points),
    resolvedDropCount: state.resolvedDropCount + 1,
    lastPoints: points,
    lastBucket: ball.bucketIndex + 1,
    streak: points >= 8 ? state.streak + 1 : 0,
    activeBalls: state.activeBalls.map((entry) =>
      entry.id === ball.id
        ? markBallSettled(
            {
              ...entry,
              points,
              scoreBreakdown: createScoreBreakdown(entry, points),
            },
            now,
          )
        : entry,
    ),
  }
}

function settleDueBalls(state: GameState, now: number): GameState {
  const dueBallIds = state.activeBalls
    .filter((ball) => ball.state === 'falling' && ball.settleAt <= now)
    .sort((left, right) => left.settleAt - right.settleAt)
    .map((ball) => ball.id)

  if (dueBallIds.length === 0) {
    return state
  }

  let nextState = state

  for (const ballId of dueBallIds) {
    const ball = nextState.activeBalls.find((entry) => entry.id === ballId)

    if (ball === undefined || ball.state !== 'falling') {
      continue
    }

    nextState = settleBall(nextState, ball, now)
  }

  return nextState
}

function cleanupBalls(state: GameState, now: number): GameState {
  const activeBalls = state.activeBalls.filter((ball) => ball.removeAt > now)

  if (activeBalls.length === state.activeBalls.length) {
    return state
  }

  return {
    ...state,
    activeBalls,
  }
}

function hasUsedCurrentTopicFeature(
  state: GameState,
  topicId: TaskTopicId | null,
): boolean {
  if (topicId === null || state.currentRunStats === null) {
    return false
  }

  const { featureUsage } = state.currentRunStats

  switch (topicId) {
    case 'variables':
      return featureUsage.usedChooseInput || featureUsage.usedVariables
    case 'conditions':
      return featureUsage.usedIf
    case 'functions':
      return featureUsage.usedHelperCall
    case 'loops':
      return featureUsage.usedFor
    case 'lists':
      return featureUsage.usedLists
    default:
      return false
  }
}

function didCompleteTopicGoal(
  state: GameState,
  topicId: TaskTopicId,
  runStats: RunStats,
): boolean {
  // Predicates check CODE SHAPE (source patterns + compile-time feature usage),
  // not RUN OUTCOMES. Ball outcomes depend on random peg decisions so gating
  // progression on them is flaky: the same correct code would advance one
  // run and fail the next. Instead, we verify the program demonstrates the
  // concept being taught, and require at least one ball to have resolved
  // (so an empty/no-op program doesn't advance).
  const combinedSource = `${state.programSource}\n${state.helperProgramSource}`
  const droppedSomething = runStats.resolvedBalls > 0

  switch (topicId) {
    case 'variables':
      if (!droppedSomething) return false
      // Phase 0: use choose_input(...) to aim
      if (state.topicPhase === 0) {
        return runStats.featureUsage.usedChooseInput
      }
      // Phase 1: store portal_side in a named variable, then pass that name
      // into choose_input. Both a real assignment (usedVariables) and the
      // shape "<name> = portal_side" / "choose_input(<name>)" must appear.
      return (
        runStats.featureUsage.usedChooseInput &&
        runStats.featureUsage.usedVariables &&
        /\b\w+\s*=\s*portal_side\b/.test(combinedSource) &&
        /\bchoose_input\s*\(\s*\w+\s*\)/.test(combinedSource)
      )
    case 'conditions':
      // Phase 0: if-statement that actually skips a negative ball at runtime.
      // The ball queue forces queue[0] = 'negative' while conditions is active,
      // so a correct if/skip program will execute the skip branch. We still
      // require a real drop after the skip so the meter ticks.
      if (state.topicPhase === 0) {
        if (!droppedSomething) return false
        return (
          runStats.featureUsage.usedIf &&
          runStats.skippedNegativeBallCount > 0 &&
          /\bnext_ball\b/.test(combinedSource) &&
          /\bnegative_ball\b/.test(combinedSource) &&
          /\bskip_ball\s*\(\s*\)/.test(combinedSource)
        )
      }
      // Phase 1: shape-only validation. The player writes idiomatic if/else
      // (skip in the if branch, choose_input(2) + drop in the else branch).
      // The queue forces queue[0] = negative on the first run after conditions
      // unlocks, so the else branch never gets a chance to fire on that run.
      // Requiring resolvedBalls > 0 here would silently strand the player
      // even though the code is correct. We accept either a skip-only run OR
      // a drop run as proof "something happened", and trust the source
      // patterns to verify the if/else shape.
      return (
        (droppedSomething || runStats.skippedNegativeBallCount > 0) &&
        runStats.featureUsage.usedIf &&
        /\bnext_ball\b/.test(combinedSource) &&
        /\bnegative_ball\b/.test(combinedSource) &&
        /\belse\s*:/.test(combinedSource) &&
        /\bskip_ball\s*\(\s*\)/.test(combinedSource) &&
        /\bchoose_input\s*\(\s*2\s*\)/.test(combinedSource)
      )
    case 'functions':
      if (!droppedSomething) return false
      // Phase 0: call the pre-defined helper from main
      if (state.topicPhase === 0) {
        return runStats.featureUsage.usedHelperCall
      }
      // Phase 1: player defines their own helper and calls it from main
      return (
        runStats.featureUsage.usedHelperCall &&
        /\bdef\s+\w+\s*\(/.test(state.helperProgramSource) &&
        state.helperProgramSource.trim() !== INITIAL_HELPER_SOURCE.trim()
      )
    case 'loops':
      if (!droppedSomething) return false
      // Phase 0: for loop with range
      if (state.topicPhase === 0) {
        return (
          runStats.featureUsage.usedFor &&
          /\bfor\s+\w+\s+in\s+range\s*\(/.test(combinedSource)
        )
      }
      // Phase 1: for loop that calls a helper
      return (
        runStats.featureUsage.usedFor &&
        runStats.featureUsage.usedHelperCall &&
        /\bfor\s+\w+\s+in\s+range\s*\(/.test(combinedSource)
      )
    case 'lists':
      if (!droppedSomething) return false
      // Phase 0: assign a list literal made of plain numbers and iterate it.
      // Restricting phase 0 to literal-number lists prevents phase-1 solutions
      // (which reference bonus_map) from accidentally satisfying phase 0.
      if (state.topicPhase === 0) {
        return (
          runStats.featureUsage.usedLists &&
          runStats.featureUsage.usedFor &&
          /=\s*\[\s*\d+(?:\s*,\s*\d+)*\s*\]/.test(combinedSource) &&
          /\bfor\s+\w+\s+in\s+\w+\s*:/.test(combinedSource)
        )
      }
      // Phase 1: read bonus_map via indexing, loop it, and aim at the best input.
      // Note: bonus_map is a seeded list so the canonical solution does not need
      // a `plan = [...]` literal. The `bonus_map[` regex proves list usage on its
      // own; usedLists would only fire if the player also defined a fresh list.
      return (
        runStats.featureUsage.usedFor &&
        /\bbonus_map\s*\[/.test(combinedSource) &&
        /\bchoose_input\s*\(\s*\w+\s*\)/.test(combinedSource)
      )
    default:
      return false
  }
}

function refreshMachineState(state: GameState): GameState {
  // Keep portal fixed during onboarding and variables phase 0
  const keepPortalFixed =
    state.onboardingPhase < 2 ||
    (state.currentTopicId === 'variables' && state.topicPhase === 0)

  return {
    ...state,
    ballQueue: getRefilledQueue(state),
    ballQueueCursor: 0,
    moduleStates: {
      board: {
        portalSide: keepPortalFixed
          ? state.moduleStates.board.portalSide
          : rollPortalSide(),
        // Always reroll bonus_map between runs so the player actually has to
        // read it each run instead of memorising one hot input.
        bonusMap: rollBonusMap(),
      },
    },
  }
}

function getNextOnboardingTaskId(
  tasks: GameTask[],
  solvedTaskIds: string[],
): string | null {
  const solvedTaskSet = new Set(solvedTaskIds)
  const onboardingTasks = tasks
    .filter((task) => task.kind === 'onboarding')
    .sort((left, right) => left.taskOrder - right.taskOrder)

  return onboardingTasks.find((task) => !solvedTaskSet.has(task.id))?.id ?? null
}

function unlockTopic(
  state: GameState,
  topicId: TaskTopicId,
  topics: TopicDefinition[],
): GameState {
  const topic = getTopicById(topics, topicId)

  if (topic === null) {
    return state
  }

  let unlocks = state.unlocks
  let helperProgramSource = state.helperProgramSource

  switch (topicId) {
    case 'variables':
      unlocks = {
        ...unlocks,
        editorEditable: true,
        lineCapacity: Math.max(unlocks.lineCapacity, 3),
        allowedCommands: unlocks.allowedCommands.includes('choose_input')
          ? unlocks.allowedCommands
          : [...unlocks.allowedCommands, 'choose_input'],
        unlockedConstructs: unlocks.unlockedConstructs.includes('variables')
          ? unlocks.unlockedConstructs
          : [...unlocks.unlockedConstructs, 'variables'],
      }
      break
    case 'conditions':
      unlocks = {
        ...unlocks,
        lineCapacity: Math.max(unlocks.lineCapacity, 5),
        allowedCommands: unlocks.allowedCommands.includes('skip_ball')
          ? unlocks.allowedCommands
          : [...unlocks.allowedCommands, 'skip_ball'],
        unlockedConstructs: unlocks.unlockedConstructs.includes('if')
          ? unlocks.unlockedConstructs
          : [...unlocks.unlockedConstructs, 'if'],
      }
      break
    case 'functions':
      unlocks = {
        ...unlocks,
        unlockedConstructs: unlocks.unlockedConstructs.includes('functions')
          ? unlocks.unlockedConstructs
          : [...unlocks.unlockedConstructs, 'functions'],
      }
      if (helperProgramSource.trim() === '') {
        helperProgramSource = INITIAL_HELPER_SOURCE
      }
      break
    case 'loops':
      unlocks = {
        ...unlocks,
        unlockedConstructs: unlocks.unlockedConstructs.includes('for')
          ? unlocks.unlockedConstructs
          : [...unlocks.unlockedConstructs, 'for'],
      }
      break
    case 'lists':
      unlocks = {
        ...unlocks,
        // B3: Lists Phase 2 algorithm (find biggest multiplier in bonus_map)
        // needs ~8 lines. Bump capacity at the lists unlock so the algorithm
        // fits even before the per-checkpoint reward grows the limit further.
        lineCapacity: Math.max(unlocks.lineCapacity, 9),
        unlockedConstructs: unlocks.unlockedConstructs.includes('lists')
          ? unlocks.unlockedConstructs
          : [...unlocks.unlockedConstructs, 'lists'],
      }
      break
    default:
      break
  }

  const learnedTopicIds = state.learnedTopicIds.includes(topicId)
    ? state.learnedTopicIds
    : [...state.learnedTopicIds, topicId]
  const shouldRegenerateQueue = topicId === 'conditions'
  const phase0 = topic.phases[0]

  return revalidatePrograms(
    prependFeedEntries(
      {
        ...state,
        unlocks,
        helperProgramSource,
        currentTopicId: topicId,
        learnedTopicIds,
        topicStage: 'new_unlock_spotlight',
        topicPhase: 0,
        topicMeter: 0,
        topicMeterGoal: phase0.meterGoal,
        activeCheckpointTaskIds: [],
        checkpointIndex: 0,
        activeTaskId: null,
        ballQueue: shouldRegenerateQueue
          ? createBallQueue({
              conditionsUnlocked: learnedTopicIds.includes('conditions'),
              currentTopicId: topicId,
              topicStage: 'new_unlock_spotlight',
            })
          : getRefilledQueue({
              ...state,
              learnedTopicIds,
            }),
        ballQueueCursor: 0,
        moduleStates: {
          board: {
            portalSide: rollPortalSide(),
            bonusMap: rollBonusMap(),
          },
        },
      },
      [
        {
          type: 'module_installed',
          topicId,
        },
      ],
    ),
  )
}

function generateRunTip(state: GameState): string | null {
  const stats = state.currentRunStats
  if (stats === null) return null

  // Player skipped a negative ball but no ball reached the board this run.
  // Most often: their if-branch consumed the only forced-negative ball at
  // queue[0] and there was no follow-up drop_ball() to launch the next one.
  // Surface the exact next step instead of letting the meter silently not
  // advance. Checked BEFORE tipDeterministic so the targeted advice always
  // wins on the very first failing run.
  if (
    state.learnedTopicIds.includes('conditions') &&
    stats.skippedNegativeBallCount > 0 &&
    stats.resolvedBalls === 0
  ) {
    return 'tipSkippedButNoDrop'
  }

  // First completed run: explain deterministic code vs random trajectory
  if (state.resolvedDropCount <= 1) return 'tipDeterministic'

  if (stats.portalSplitCount > 0) return 'tipPortalMatch'
  if (stats.skippedNegativeBallCount > 0) return 'tipNegativeSkipped'
  if (stats.centerBallHitCount > 0) return 'tipCenterHit'

  // Suggest something the player hasn't done yet
  if (
    state.learnedTopicIds.includes('variables') &&
    stats.portalSplitCount === 0
  ) {
    return 'tipTryPortal'
  }
  if (
    state.learnedTopicIds.includes('conditions') &&
    stats.skippedNegativeBallCount === 0
  ) {
    return 'tipTrySkip'
  }
  if (
    state.learnedTopicIds.includes('conditions') &&
    stats.centerBallHitCount === 0 &&
    stats.skippedNegativeBallCount > 0
  ) {
    return 'tipTryCenterInput'
  }

  return 'tipGoodRun'
}

function completeRun(
  state: GameState,
  tasks: GameTask[],
  topics: TopicDefinition[],
): GameState {
  const runTip = generateRunTip(state)

  let nextState: GameState = {
    ...state,
    isRunning: false,
    activeLineNumber: null,
    nextSpawnAt: null,
    plannedBallCount: 0,
    lastRunTip: runTip,
  }

  if (nextState.topicStage === 'onboarding') {
    const nextTaskId = getNextOnboardingTaskId(tasks, nextState.solvedTaskIds)

    if (nextState.onboardingPhase === 0) {
      // Phase 0 -> 1: unlock editor + choose_input only, no variables yet
      nextState = {
        ...nextState,
        onboardingPhase: 1,
        unlocks: {
          ...nextState.unlocks,
          editorEditable: true,
          lineCapacity: 2,
          allowedCommands: nextState.unlocks.allowedCommands.includes('choose_input')
            ? nextState.unlocks.allowedCommands
            : [...nextState.unlocks.allowedCommands, 'choose_input'],
        },
        programSource: 'drop_ball()',
        currentRunFeatureUsage: null,
        currentRunStats: null,
        plannedBallCount: 0,
      }
      // Keep portal fixed during phase 1 (don't randomize)
      nextState = revalidatePrograms(nextState)
      return nextState
    }

    if (nextState.onboardingPhase === 1) {
      // Phase 1 -> 2: require choose_input usage before unlocking variables
      const usedChooseInput = nextState.currentRunStats?.featureUsage.usedChooseInput ?? false
      nextState = refreshMachineState({
        ...nextState,
        currentRunFeatureUsage: null,
        currentRunStats: null,
        plannedBallCount: 0,
      })
      nextState = revalidatePrograms(nextState)

      if (usedChooseInput) {
        nextState = { ...nextState, onboardingPhase: 2 }

        if (nextTaskId !== null) {
          return {
            ...nextState,
            activeTaskId: nextTaskId,
          }
        }

        return unlockTopic(nextState, 'variables', topics)
      }

      return nextState
    }

    // Phase 2+: original flow
    nextState = refreshMachineState({
      ...nextState,
      currentRunFeatureUsage: null,
      currentRunStats: null,
      plannedBallCount: 0,
    })
    nextState = revalidatePrograms(nextState)

    if (nextTaskId !== null) {
      return {
        ...nextState,
        activeTaskId: nextTaskId,
      }
    }

    return unlockTopic(nextState, 'variables', topics)
  }

  if (
    nextState.topicStage === 'new_unlock_spotlight' &&
    hasUsedCurrentTopicFeature(nextState, nextState.currentTopicId)
  ) {
    nextState = {
      ...nextState,
      topicStage: 'topic_active',
    }
  }

  if (
    (nextState.topicStage === 'topic_active' ||
      nextState.topicStage === 'new_unlock_spotlight') &&
    nextState.currentTopicId !== null &&
    nextState.currentRunStats !== null
  ) {
    const didCompleteGoal = didCompleteTopicGoal(
      nextState,
      nextState.currentTopicId,
      nextState.currentRunStats,
    )
    const targetTopic = getTopicById(topics, nextState.currentTopicId)

    if (targetTopic !== null && didCompleteGoal) {
      const currentPhase = targetTopic.phases[nextState.topicPhase] ?? targetTopic.phases[0]
      const nextMeter = Math.min(currentPhase.meterGoal, nextState.topicMeter + 1)
      nextState = {
        ...nextState,
        topicMeter: nextMeter,
        topicMeterGoal: currentPhase.meterGoal,
      }

      if (nextMeter >= currentPhase.meterGoal) {
        nextState = prependFeedEntries(
          {
            ...nextState,
            topicStage: 'checkpoint_ready',
            activeCheckpointTaskIds: currentPhase.masteryTaskIds,
            checkpointIndex: 0,
          },
          [
            {
              type: 'checkpoint_ready',
              topicId: targetTopic.id,
            },
          ],
        )
      }
    }
  }

  nextState = refreshMachineState(nextState)
  nextState = revalidatePrograms({
    ...nextState,
    currentRunFeatureUsage: null,
    currentRunStats: null,
    plannedBallCount: 0,
  })

  return nextState
}

function finalizeRun(
  state: GameState,
  tasks: GameTask[],
  topics: TopicDefinition[],
  now: number,
): GameState {
  const hasVisibleBalls = state.activeBalls.some((ball) => ball.removeAt > now)

  if (state.isRunning || state.queuedSteps.length > 0 || hasVisibleBalls) {
    return state
  }

  if (state.currentRunStats === null) {
    return {
      ...state,
      activeLineNumber: null,
    }
  }

  return completeRun(state, tasks, topics)
}

export function createInitialGameState(): GameState {
  const initialState: GameState = {
    currentView: 'play',
    score: 0,
    resolvedDropCount: 0,
    isRunning: false,
    unlocks: {
      editorEditable: false,
      lineCapacity: 1,
      helperLineCapacity: BASE_HELPER_LINE_LIMIT,
      allowedCommands: ['drop_ball'],
      unlockedConstructs: [],
    },
    programSource: INITIAL_PROGRAM_SOURCE,
    helperProgramSource: '',
    programValidation: {
      isValid: true,
      issues: [],
      executableLineCount: 1,
      executionStepCount: 1,
      helperCount: 0,
    },
    helperProgramValidation: {
      isValid: true,
      issues: [],
      executableLineCount: 0,
      executionStepCount: 0,
      helperCount: 0,
    },
    queuedSteps: [],
    activeLineNumber: null,
    activeBalls: [],
    nextBallId: 1,
    nextSpawnAt: null,
    lastPoints: 0,
    lastBucket: 5,
    streak: 0,
    ballQueue: createBallQueue({
      conditionsUnlocked: false,
      currentTopicId: null,
      topicStage: 'onboarding',
    }),
    ballQueueCursor: 0,
    currentTopicId: null,
    learnedTopicIds: [],
    masteredTopicIds: [],
    topicStage: 'onboarding',
    topicMeter: 0,
    topicMeterGoal: 0,
    activeCheckpointTaskIds: [],
    checkpointIndex: 0,
    activeTaskId: null,
    pausedTaskAnswers: {},
    solvedTaskIds: [],
    moduleStates: createInitialModuleState(),
    supportUpgradeIds: [],
    feedEntries: [],
    nextFeedEntryId: 1,
    currentRunFeatureUsage: null,
    currentRunStats: null,
    plannedBallCount: 0,
    hasOpenedShop: false,
    onboardingPhase: 0,
    topicPhase: 0,
    autoRunEnabled: false,
    lastRunTip: null,
    lastFeederSpawnAt: 0,
  }

  return revalidatePrograms(initialState)
}

export function setCurrentView(state: GameState, view: GameView): GameState {
  if (view === state.currentView || state.isRunning) {
    return state
  }

  if (view === 'shop' && !canOpenShop(state)) {
    return state
  }

  const nextState: GameState = {
    ...state,
    currentView: view,
  }

  if (view === 'shop' && !state.hasOpenedShop) {
    return prependFeedEntries(
      {
        ...nextState,
        hasOpenedShop: true,
      },
      [{ type: 'shop_opened' }],
    )
  }

  return nextState
}

export function updateProgramSource(
  state: GameState,
  programSource: string,
): GameState {
  if (state.isRunning) {
    return state
  }

  return revalidatePrograms({
    ...state,
    programSource,
  })
}

export function updateHelperProgramSource(
  state: GameState,
  helperProgramSource: string,
): GameState {
  if (state.isRunning) {
    return state
  }

  return revalidatePrograms({
    ...state,
    helperProgramSource,
  })
}

export function startProgramRun(state: GameState): GameState {
  if (state.isRunning || state.activeTaskId !== null) {
    return state
  }

  // B1: During Conditions Phase 0, force the next ball to be negative on every
  // run so the player always has a chance to exercise their if/skip logic.
  // The forced injection stops as soon as the player advances to Phase 1.
  let workingState = state
  if (
    state.currentTopicId === 'conditions' &&
    state.topicPhase === 0 &&
    state.ballQueue[state.ballQueueCursor] !== 'negative'
  ) {
    const forcedQueue = [...state.ballQueue]
    forcedQueue[state.ballQueueCursor] = 'negative'
    workingState = { ...state, ballQueue: forcedQueue }
  }

  const parsed = parseProgram(
    workingState.programSource,
    workingState.helperProgramSource,
    workingState.unlocks.lineCapacity,
    workingState.unlocks.helperLineCapacity,
    workingState.unlocks.allowedCommands,
    workingState.unlocks.unlockedConstructs,
    getEvaluationContext(workingState),
    workingState.ballQueue.slice(workingState.ballQueueCursor),
    getListEvaluationContext(workingState),
  )

  if (!parsed.mainValidation.isValid || !parsed.helperValidation.isValid) {
    return {
      ...workingState,
      programValidation: parsed.mainValidation,
      helperProgramValidation: parsed.helperValidation,
      queuedSteps: [],
      activeLineNumber: null,
      isRunning: false,
      plannedBallCount: 0,
    }
  }

  if (parsed.steps.length === 0) {
    return {
      ...workingState,
      programValidation: parsed.mainValidation,
      helperProgramValidation: parsed.helperValidation,
      queuedSteps: [],
      activeLineNumber: null,
      isRunning: false,
      plannedBallCount: 0,
    }
  }

  return {
    ...workingState,
    programValidation: parsed.mainValidation,
    helperProgramValidation: parsed.helperValidation,
    queuedSteps: parsed.steps,
    isRunning: true,
    nextSpawnAt: Date.now(),
    activeLineNumber: parsed.steps[0]?.lineNumber ?? null,
    plannedBallCount: parsed.mainValidation.executionStepCount,
    currentView: workingState.currentView === 'shop' ? 'play' : workingState.currentView,
    currentRunFeatureUsage: parsed.featureUsage,
    currentRunStats: createRunStats(parsed.featureUsage),
  }
}

export function advanceProgramRun(
  state: GameState,
  tasks: GameTask[],
  topics: TopicDefinition[],
): GameState {
  const now = Date.now()

  let nextState = cleanupBalls(state, now)
  nextState = settleDueBalls(nextState, now)
  nextState = spawnDueBalls(nextState, now)
  nextState = cleanupBalls(nextState, now)

  // Feeder balls (from the default_feeder upgrade) are passive and must not
  // block the main run from finishing. Only program-generated balls (main /
  // helper / portal children) count toward run completion.
  const nonFeederBalls = nextState.activeBalls.filter(
    (ball) => ball.source !== 'feeder',
  )
  if (
    nextState.isRunning &&
    nextState.queuedSteps.length === 0 &&
    nonFeederBalls.length === 0
  ) {
    nextState = {
      ...nextState,
      isRunning: false,
      activeLineNumber: null,
      nextSpawnAt: null,
      plannedBallCount: 0,
    }
  }

  return finalizeRun(nextState, tasks, topics, now)
}

export function startCheckpoint(state: GameState): GameState {
  if (
    state.topicStage !== 'checkpoint_ready' ||
    state.activeCheckpointTaskIds.length === 0
  ) {
    return state
  }

  return {
    ...state,
    topicStage: 'checkpoint_active',
    checkpointIndex: 0,
    activeTaskId: state.activeCheckpointTaskIds[0] ?? null,
  }
}

export function pauseActiveTask(
  state: GameState,
  mainAnswer: string,
  helperAnswer: string,
): GameState {
  if (state.activeTaskId === null) {
    return state
  }
  // Onboarding tasks cannot be paused
  const activeId = state.activeTaskId
  return {
    ...state,
    pausedTaskAnswers: {
      ...state.pausedTaskAnswers,
      [activeId]: { main: mainAnswer, helper: helperAnswer },
    },
    activeTaskId: null,
  }
}

export function resumeActiveCheckpointTask(state: GameState): GameState {
  if (
    state.topicStage !== 'checkpoint_active' ||
    state.activeTaskId !== null ||
    state.activeCheckpointTaskIds.length === 0
  ) {
    return state
  }
  const taskId =
    state.activeCheckpointTaskIds[state.checkpointIndex] ??
    state.activeCheckpointTaskIds[0] ??
    null
  return {
    ...state,
    activeTaskId: taskId,
  }
}

export function dismissUnlockSpotlight(state: GameState): GameState {
  if (state.topicStage !== 'new_unlock_spotlight') {
    return state
  }

  return {
    ...state,
    topicStage: 'topic_active',
  }
}

// D1/D2/D3 reward constants (FR6 alignment): mini-task results influence
// progression via points + line-capacity rewards.
const POINTS_PER_TASK_CORRECT = 10
const POINTS_PER_TASK_WRONG = 5

// D3: helper that grants +1 main and +1 helper line capacity. Applied at every
// checkpoint group boundary (phase advance and topic mastery).
function grantCheckpointReward(s: GameState): GameState {
  return {
    ...s,
    unlocks: {
      ...s.unlocks,
      lineCapacity: s.unlocks.lineCapacity + 1,
      helperLineCapacity: s.unlocks.helperLineCapacity + 1,
    },
  }
}

export function applyTaskResult(
  state: GameState,
  task: GameTask,
  wasCorrect: boolean,
  tasks: GameTask[],
  topics: TopicDefinition[],
): GameState {
  if (!wasCorrect) {
    // D2: -5 points on incorrect mastery answer. Onboarding tasks are
    // exempt from the penalty (the player is still learning the basics).
    // Clamped at 0 so the score never goes negative; score-chip flash
    // communicates the deduction.
    if (task.kind !== 'mastery') {
      return state
    }
    return {
      ...state,
      score: Math.max(0, state.score - POINTS_PER_TASK_WRONG),
    }
  }

  // Clear any paused answer for this task since it's now solved
  const remainingPausedAnswers = { ...state.pausedTaskAnswers }
  delete remainingPausedAnswers[task.id]

  const nextState = prependFeedEntries(
    {
      ...state,
      // D1: +10 points on correct mastery / onboarding task.
      score: state.score + POINTS_PER_TASK_CORRECT,
      pausedTaskAnswers: remainingPausedAnswers,
      solvedTaskIds: state.solvedTaskIds.includes(task.id)
        ? state.solvedTaskIds
        : [...state.solvedTaskIds, task.id],
    },
    [
      {
        type: 'task_solved',
        taskId: task.id,
        topicId: task.topicId === 'onboarding' ? undefined : task.topicId,
      },
    ],
  )

  if (task.kind === 'onboarding') {
    const nextOnboardingTaskId = getNextOnboardingTaskId(
      tasks,
      nextState.solvedTaskIds,
    )

    if (nextOnboardingTaskId !== null) {
      return {
        ...nextState,
        activeTaskId: nextOnboardingTaskId,
      }
    }

    return unlockTopic(
      {
        ...nextState,
        activeTaskId: null,
      },
      'variables',
      topics,
    )
  }

  if (state.currentTopicId === null) {
    return {
      ...nextState,
      activeTaskId: null,
    }
  }

  const nextCheckpointIndex = state.checkpointIndex + 1

  if (nextCheckpointIndex < state.activeCheckpointTaskIds.length) {
    return {
      ...nextState,
      topicStage: 'checkpoint_active',
      checkpointIndex: nextCheckpointIndex,
      activeTaskId: state.activeCheckpointTaskIds[nextCheckpointIndex] ?? null,
    }
  }

  // Phase 0 complete → advance to phase 1 (don't master yet)
  if (state.topicPhase === 0 && state.currentTopicId !== null) {
    const currentTopic = getTopicById(topics, state.currentTopicId)
    if (currentTopic !== null && currentTopic.phases.length > 1) {
      const phase1 = currentTopic.phases[1]
      // D3: checkpoint group cleared → +1 main / +1 helper line capacity.
      const rewardedNextState = grantCheckpointReward(nextState)
      return revalidatePrograms(
        prependFeedEntries(
          {
            ...rewardedNextState,
            activeTaskId: null,
            topicPhase: 1,
            // Re-fire the unlock spotlight so the phase-2 guide pops.
            // App.tsx getUnlockHelpEntryId() resolves a distinct -phase2
            // help id, so a previously dismissed phase-1 guide does not
            // suppress this one.
            topicStage: 'new_unlock_spotlight',
            topicMeter: 0,
            topicMeterGoal: phase1.meterGoal,
            activeCheckpointTaskIds: [],
            checkpointIndex: 0,
          },
          [
            {
              type: 'phase_advanced',
              topicId: state.currentTopicId,
            },
          ],
        ),
      )
    }
  }

  // Phase 1 complete → master the topic and unlock next
  const masteredTopicId = state.currentTopicId!
  // D3: checkpoint group cleared → +1 main / +1 helper line capacity.
  const rewardedForMastery = grantCheckpointReward(nextState)
  const masteredState = prependFeedEntries(
    {
      ...rewardedForMastery,
      activeTaskId: null,
      checkpointIndex: state.activeCheckpointTaskIds.length,
      activeCheckpointTaskIds: [],
      masteredTopicIds: state.masteredTopicIds.includes(masteredTopicId)
        ? state.masteredTopicIds
        : [...state.masteredTopicIds, masteredTopicId],
    },
    [
      {
        type: 'topic_mastered',
        topicId: masteredTopicId,
      },
    ],
  )

  const nextTopic = getNextTopic(topics, masteredTopicId)

  if (nextTopic === null) {
    return revalidatePrograms({
      ...masteredState,
      topicStage: 'completed',
      topicMeter: masteredState.topicMeterGoal,
      currentRunFeatureUsage: null,
      currentRunStats: null,
    })
  }

  return unlockTopic(masteredState, nextTopic.id, topics)
}

export function toggleAutoRun(state: GameState): GameState {
  // Only allow auto-run after loops topic is fully mastered
  if (!state.masteredTopicIds.includes('loops')) {
    return state
  }
  return {
    ...state,
    autoRunEnabled: !state.autoRunEnabled,
  }
}

const FEEDER_SPAWN_INTERVAL_MS = 1000

export function spawnFeederBall(state: GameState, now: number): GameState {
  if (!hasDefaultFeederUpgrade(state)) {
    return state
  }
  // Don't spawn during onboarding — the feeder upgrade is unlocked much later
  if (state.topicStage === 'onboarding') {
    return state
  }
  // Don't spawn while a learning checkpoint task is open
  if (state.activeTaskId !== null) {
    return state
  }
  // Don't spawn while the main program is running — a feeder ball in flight
  // would keep activeBalls non-empty and block the run-completion check.
  if (state.isRunning) {
    return state
  }
  // Only spawn if the interval has elapsed
  if (now - state.lastFeederSpawnAt < FEEDER_SPAWN_INTERVAL_MS) {
    return state
  }

  const outcome = createFeederBallOutcome()
  const feederBall: GameState['activeBalls'][number] = {
    id: state.nextBallId,
    lineNumber: 0,
    aim: 2,
    source: 'feeder',
    ballType: 'default',
    spawnKind: 'direct',
    portalDepth: 0,
    bucketIndex: outcome.bucketIndex,
    basePoints: outcome.basePoints,
    usedCenterBonus: outcome.usedCenterBonus,
    usedNegativePenalty: outcome.usedNegativePenalty,
    triggeredPortal: outcome.triggeredPortal,
    points: outcome.points,
    scoreBreakdown: [],
    path: outcome.path,
    spawnedAt: now,
    settleAt: now + BALL_FALL_DURATION_MS,
    removeAt: now + BALL_FALL_DURATION_MS + BALL_SETTLE_HOLD_MS,
    state: 'falling',
  }

  return {
    ...state,
    activeBalls: [...state.activeBalls, feederBall],
    nextBallId: state.nextBallId + 1,
    lastFeederSpawnAt: now,
  }
}

export function validateWriteTask(
  answer: string,
  validation: WriteValidation,
  state: GameState,
  helperAnswer?: string,
): WriteTaskResult {
  const context = getEvaluationContext(state)

  // Split editor: main answer + separate helper answer
  // Single editor helper task: detect def keyword and swap slots
  // Single editor main task: use answer as main source
  const mainSource = helperAnswer !== undefined
    ? answer
    : (validation.requiredKeywords?.some((k) => k.startsWith('def')) ?? false)
      ? state.programSource
      : answer
  const helperSource = helperAnswer !== undefined
    ? helperAnswer
    : (validation.requiredKeywords?.some((k) => k.startsWith('def')) ?? false)
      ? answer
      : state.helperProgramSource

  const parsed = parseProgram(
    mainSource,
    helperSource,
    state.unlocks.lineCapacity,
    state.unlocks.helperLineCapacity,
    state.unlocks.allowedCommands,
    state.unlocks.unlockedConstructs,
    context,
    state.ballQueue.slice(state.ballQueueCursor),
    getListEvaluationContext(state),
  )

  if (!parsed.mainValidation.isValid || !parsed.helperValidation.isValid) {
    return { passed: false, errorCode: 'parse_error' }
  }

  if (validation.requiredFeatures) {
    for (const feature of validation.requiredFeatures) {
      if (!parsed.featureUsage[feature]) {
        return { passed: false, errorCode: 'missing_feature', detail: feature }
      }
    }
  }

  const combinedAnswer = helperAnswer !== undefined
    ? answer + '\n' + helperAnswer
    : answer

  if (validation.requiredKeywords) {
    // Normalize whitespace so spacing variations like "> 1" vs ">1" or
    // "i + 1" vs "i+1" all match. We strip all whitespace from both the
    // haystack and the needle and then do a substring check.
    const stripWhitespace = (s: string) => s.replace(/\s+/g, '')
    const normalizedAnswer = stripWhitespace(combinedAnswer)
    for (const keyword of validation.requiredKeywords) {
      if (!normalizedAnswer.includes(stripWhitespace(keyword))) {
        return { passed: false, errorCode: 'missing_keyword', detail: keyword }
      }
    }
  }

  if (validation.minLines) {
    const nonEmptyLines = combinedAnswer
      .split('\n')
      .filter((l) => l.trim().length > 0).length
    if (nonEmptyLines < validation.minLines) {
      return { passed: false, errorCode: 'parse_error', detail: 'too_few_lines' }
    }
  }

  return { passed: true }
}

export function purchaseShopNode(
  state: GameState,
  nodeId: SupportUpgradeId,
): GameState {
  if (!canOpenShop(state) || state.isRunning) {
    return state
  }

  const node = SHOP_NODES.find((entry) => entry.id === nodeId)

  if (
    node === undefined ||
    !canPurchaseShopNode(state, nodeId) ||
    state.supportUpgradeIds.includes(node.id) ||
    state.score < node.cost
  ) {
    return state
  }

  return prependFeedEntries(
    revalidatePrograms({
      ...state,
      score: state.score - node.cost,
      supportUpgradeIds: [...state.supportUpgradeIds, node.id],
      unlocks: {
        ...state.unlocks,
        lineCapacity: state.unlocks.lineCapacity + (node.mainLineCapacityBonus ?? 0),
        helperLineCapacity:
          state.unlocks.helperLineCapacity + (node.helperLineCapacityBonus ?? 0),
      },
    }),
    [
      {
        type: 'support_upgrade_bought',
        upgradeId: node.id,
      },
    ],
  )
}
