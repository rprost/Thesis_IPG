import { startTransition, useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import { sfx, isMuted, setMuted } from './sfx'
import { AvailableSyntaxCard } from './components/AvailableSyntaxCard'
import { CompletionScreen } from './components/CompletionScreen'
import { HelpCenter, type HelpEntry } from './components/HelpCenter'
import { NextStepCard } from './components/NextStepCard'
import { PachinkoBoard } from './components/PachinkoBoard'
import { ProgramEditor } from './components/ProgramEditor'
import { ShopTree } from './components/ShopTree'
import { TaskModal } from './components/TaskModal'
import { WelcomeScreen } from './components/WelcomeScreen'
import {
  formatText,
  getInitialLocale,
  getLocaleContent,
  LANGUAGE_STORAGE_KEY,
} from './content'
import { clearGameState, loadGameState, saveGameState } from './persistence'
import {
  advanceProgramRun,
  applyTaskResult,
  createInitialGameState,
  dismissUnlockSpotlight,
  pauseActiveTask,
  purchaseShopNode,
  resumeActiveCheckpointTask,
  setCurrentView,
  spawnFeederBall,
  startCheckpoint,
  startProgramRun,
  toggleAutoRun,
  updateHelperProgramSource,
  updateProgramSource,
  validateWriteTask,
} from './game/engine'
import { MAX_FOR_RANGE, MAX_STEPS_PER_RUN } from './game/program'
import { canOpenShop } from './game/shop'
import type {
  GameTask,
  GameState,
  Locale,
  LockedConstruct,
  ProgramValidation,
  ReferenceExampleItem,
  ReferenceValueItem,
  SupportUpgradeId,
  TaskTopicId,
  TopicDefinition,
  UiText,
} from './types'

type NextStepModel = {
  title: string
  body: string
  stageLabel: string
  progressText: string | null
  progressValue: number | null
  actionLabel: string | null
}

type HelpEntryId =
  | 'game-intro'
  | 'unlock-variables'
  | 'unlock-variables-phase2'
  | 'unlock-conditions'
  | 'unlock-conditions-phase2'
  | 'unlock-functions'
  | 'unlock-functions-phase2'
  | 'unlock-loops'
  | 'unlock-loops-phase2'
  | 'unlock-lists'
  | 'unlock-lists-phase2'

function detectIfWithoutDrop(source: string): boolean {
  return /\bif\b/.test(source) && /\bskip_ball\b/.test(source) && !/\bdrop_ball\b/.test(source)
}

function getCurrentTopic(
  gameState: GameState,
  topics: TopicDefinition[],
): TopicDefinition | null {
  if (gameState.currentTopicId === null) {
    return null
  }

  return topics.find((topic) => topic.id === gameState.currentTopicId) ?? null
}

function getConstructLabel(construct: LockedConstruct, ui: UiText): string {
  switch (construct) {
    case 'for':
      return ui.constructForLabel
    case 'variables':
      return ui.constructVariablesLabel
    case 'if':
      return ui.constructIfLabel
    case 'functions':
      return ui.constructFunctionsLabel
    case 'lists':
      return ui.constructListsLabel
    default:
      return ui.constructFunctionsLabel
  }
}

function getProgramValidationMessage(
  validation: ProgramValidation,
  ui: UiText,
): string | null {
  if (validation.isValid) {
    return null
  }

  const prioritizedIssue =
    validation.issues.find((issue) => issue.code === 'step_limit_exceeded') ??
    validation.issues.find((issue) => issue.code === 'helper_limit_exceeded') ??
    validation.issues.find((issue) => issue.code === 'duplicate_function') ??
    validation.issues.find((issue) => issue.code === 'helper_not_defined') ??
    validation.issues.find((issue) => issue.code === 'invalid_function_definition') ??
    validation.issues.find((issue) => issue.code === 'aim_range_limit') ??
    validation.issues.find((issue) => issue.code === 'invalid_set_aim') ??
    validation.issues.find((issue) => issue.code === 'continue_outside_loop') ??
    validation.issues.find((issue) => issue.code === 'invalid_condition') ??
    validation.issues.find((issue) => issue.code === 'invalid_expression') ??
    validation.issues.find((issue) => issue.code === 'locked_construct') ??
    validation.issues.find((issue) => issue.code === 'for_range_limit') ??
    validation.issues.find((issue) => issue.code === 'unsupported_for_loop') ??
    validation.issues.find((issue) => issue.code === 'for_body_required') ??
    validation.issues.find((issue) => issue.code === 'invalid_for_body') ??
    validation.issues.find((issue) => issue.code === 'unexpected_indentation') ??
    validation.issues.find((issue) => issue.code === 'invalid_command') ??
    validation.issues.find((issue) => issue.code === 'line_capacity_exceeded') ??
    validation.issues[0]

  switch (prioritizedIssue.code) {
    case 'empty_program':
      return ui.programErrorEmpty
    case 'line_capacity_exceeded':
      return formatText(ui.programErrorTooManyLines, {
        limit: String(prioritizedIssue.limit ?? 0),
      })
    case 'invalid_command':
      return formatText(ui.programErrorInvalidLine, {
        line: String(prioritizedIssue.lineNumber ?? 1),
      })
    case 'locked_construct':
      return formatText(ui.programErrorLockedConstruct, {
        construct: getConstructLabel(
          prioritizedIssue.construct ?? 'functions',
          ui,
        ),
      })
    case 'unsupported_for_loop':
      return formatText(ui.programErrorUnsupportedForLoop, {
        line: String(prioritizedIssue.lineNumber ?? 1),
      })
    case 'for_range_limit':
      return formatText(ui.programErrorForRangeLimit, {
        line: String(prioritizedIssue.lineNumber ?? 1),
        max: String(prioritizedIssue.maxRange ?? MAX_FOR_RANGE),
      })
    case 'for_body_required':
      return formatText(ui.programErrorForBodyRequired, {
        line: String(prioritizedIssue.lineNumber ?? 1),
      })
    case 'invalid_for_body':
      return formatText(ui.programErrorInvalidForBody, {
        line: String(prioritizedIssue.lineNumber ?? 1),
      })
    case 'unexpected_indentation':
      return formatText(ui.programErrorUnexpectedIndentation, {
        line: String(prioritizedIssue.lineNumber ?? 1),
      })
    case 'step_limit_exceeded':
      return formatText(ui.programErrorStepLimitExceeded, {
        max: String(prioritizedIssue.maxSteps ?? MAX_STEPS_PER_RUN),
      })
    case 'invalid_expression':
      return formatText(ui.programErrorInvalidExpression, {
        line: String(prioritizedIssue.lineNumber ?? 1),
      })
    case 'invalid_condition':
      return formatText(ui.programErrorInvalidCondition, {
        line: String(prioritizedIssue.lineNumber ?? 1),
      })
    case 'invalid_set_aim':
      return formatText(ui.programErrorInvalidSetAim, {
        line: String(prioritizedIssue.lineNumber ?? 1),
      })
    case 'continue_outside_loop':
      return ui.programErrorContinueOutsideLoop
        ? formatText(ui.programErrorContinueOutsideLoop, {
            line: String(prioritizedIssue.lineNumber ?? 1),
          })
        : `Line ${String(prioritizedIssue.lineNumber ?? 1)}: continue can only be used inside a for loop.`
    case 'aim_range_limit':
      return formatText(ui.programErrorAimRangeLimit, {
        line: String(prioritizedIssue.lineNumber ?? 1),
      })
    case 'invalid_function_definition':
      return formatText(ui.programErrorInvalidFunctionDefinition, {
        line: String(prioritizedIssue.lineNumber ?? 1),
      })
    case 'duplicate_function':
      return formatText(ui.programErrorDuplicateFunction, {
        line: String(prioritizedIssue.lineNumber ?? 1),
        name: prioritizedIssue.helperName ?? 'helper',
      })
    case 'helper_limit_exceeded':
      return formatText(ui.programErrorHelperLimitExceeded, {
        limit: String(prioritizedIssue.limit ?? 1),
      })
    case 'helper_line_limit_exceeded':
      return formatText(ui.programErrorHelperLineLimitExceeded, {
        limit: String(prioritizedIssue.limit ?? 6),
      })
    case 'helper_not_defined':
      return formatText(ui.programErrorHelperNotDefined, {
        line: String(prioritizedIssue.lineNumber ?? 1),
        name: prioritizedIssue.helperName ?? 'helper',
      })
    default:
      return ui.runBlockedInvalidProgram
  }
}

function getUnlockHelpEntryId(
  topicId: TaskTopicId,
  topicPhase: number,
): HelpEntryId {
  const isPhase2 = topicPhase >= 1
  switch (topicId) {
    case 'variables':
      return isPhase2 ? 'unlock-variables-phase2' : 'unlock-variables'
    case 'conditions':
      return isPhase2 ? 'unlock-conditions-phase2' : 'unlock-conditions'
    case 'functions':
      return isPhase2 ? 'unlock-functions-phase2' : 'unlock-functions'
    case 'loops':
      return isPhase2 ? 'unlock-loops-phase2' : 'unlock-loops'
    case 'lists':
      return isPhase2 ? 'unlock-lists-phase2' : 'unlock-lists'
    default:
      return 'unlock-variables'
  }
}

function buildNextStepModel(
  gameState: GameState,
  topics: TopicDefinition[],
  ui: UiText,
): NextStepModel {
  const currentTopic = getCurrentTopic(gameState, topics)
  const progressText =
    currentTopic !== null && gameState.topicMeterGoal > 0
      ? formatText(ui.nextStepProgressValue, {
          current: String(gameState.topicMeter),
          total: String(gameState.topicMeterGoal),
        })
      : null
  const progressValue =
    currentTopic !== null && gameState.topicMeterGoal > 0
      ? gameState.topicMeter / gameState.topicMeterGoal
      : null

  switch (gameState.topicStage) {
    case 'onboarding':
      return {
        title: gameState.onboardingPhase >= 1
          ? ui.nextStepOnboardingPhase1Title
          : ui.nextStepOnboardingTitle,
        body: gameState.onboardingPhase >= 1
          ? ui.nextStepOnboardingPhase1Body
          : ui.nextStepOnboardingBody,
        stageLabel: ui.nextStepStageOnboarding,
        progressText: null,
        progressValue: null,
        actionLabel: null,
      }
    case 'checkpoint_ready':
      return {
        title: currentTopic?.title ?? ui.nextStepCheckpointTitle,
        body: formatText(ui.nextStepCheckpointReadyBody, {
          topic: currentTopic?.title ?? ui.nextStepCheckpointTitle,
        }),
        stageLabel: ui.nextStepStageCheckpointReady,
        progressText,
        progressValue: 1,
        actionLabel: ui.currentGoalStartCheckpointButton,
      }
    case 'checkpoint_active':
      return {
        title: currentTopic?.title ?? ui.nextStepCheckpointTitle,
        body: formatText(ui.nextStepCheckpointActiveBody, {
          topic: currentTopic?.title ?? ui.nextStepCheckpointTitle,
        }),
        stageLabel: ui.nextStepStageCheckpointActive,
        progressText,
        progressValue: 1,
        actionLabel:
          gameState.activeTaskId === null
            ? ui.nextStepResumeCheckpointButton
            : null,
      }
    case 'completed':
      return {
        title: ui.nextStepCompletedTitle,
        body: ui.nextStepCompletedBody,
        stageLabel: ui.nextStepStageCompleted,
        progressText: null,
        progressValue: null,
        actionLabel: null,
      }
    case 'new_unlock_spotlight':
    case 'topic_active':
    default: {
      const phase = currentTopic?.phases[gameState.topicPhase] ?? null
      const phaseLabel = formatText(ui.nextStepPhaseLabel, {
        current: String(gameState.topicPhase + 1),
      })
      return {
        title: currentTopic?.title ?? ui.nextStepLearningTitle,
        body: phase?.nextActionText ?? ui.nextStepOnboardingBody,
        stageLabel:
          gameState.topicStage === 'new_unlock_spotlight'
            ? ui.nextStepStageUnlocked
            : `${ui.nextStepStageLearning} - ${phaseLabel}`,
        progressText,
        progressValue,
        actionLabel: null,
      }
    }
  }
}

function buildHelpCatalog(ui: UiText): Record<HelpEntryId, HelpEntry> {
  return {
    'game-intro': {
      id: 'game-intro',
      title: ui.guideGameIntroTitle,
      body: ui.guideGameIntroBody,
      snippet: 'drop_ball()',
    },
    'unlock-variables': {
      id: 'unlock-variables',
      title: ui.guideVariablesUnlockTitle,
      body: ui.guideVariablesUnlockBody,
      snippet: 'choose_input(2)\ndrop_ball()',
    },
    'unlock-variables-phase2': {
      id: 'unlock-variables-phase2',
      title: ui.guideVariablesPhase2Title,
      body: ui.guideVariablesPhase2Body,
      snippet: 'target = portal_side\nchoose_input(target)\ndrop_ball()',
    },
    'unlock-conditions': {
      id: 'unlock-conditions',
      title: ui.guideConditionsUnlockTitle,
      body: ui.guideConditionsUnlockBody,
      snippet: 'if next_ball == negative_ball:\n    skip_ball()\ndrop_ball()',
    },
    'unlock-conditions-phase2': {
      id: 'unlock-conditions-phase2',
      title: ui.guideConditionsPhase2Title,
      body: ui.guideConditionsPhase2Body,
      snippet:
        'if next_ball == negative_ball:\n    skip_ball()\nelse:\n    choose_input(2)\n    drop_ball()',
    },
    'unlock-functions': {
      id: 'unlock-functions',
      title: ui.guideFunctionsUnlockTitle,
      body: ui.guideFunctionsUnlockBody,
      snippet: 'follow_portal()',
    },
    'unlock-functions-phase2': {
      id: 'unlock-functions-phase2',
      title: ui.guideFunctionsPhase2Title,
      body: ui.guideFunctionsPhase2Body,
      snippet:
        'def smart_shot():\n    if next_ball == center_ball:\n        choose_input(2)\n    else:\n        choose_input(portal_side)\n    drop_ball()\n\nsmart_shot()',
    },
    'unlock-loops': {
      id: 'unlock-loops',
      title: ui.guideLoopsUnlockTitle,
      body: ui.guideLoopsUnlockBody,
      snippet: 'for ball in range(3):\n    choose_input(portal_side)\n    drop_ball()',
    },
    'unlock-loops-phase2': {
      id: 'unlock-loops-phase2',
      title: ui.guideLoopsPhase2Title,
      body: ui.guideLoopsPhase2Body,
      snippet: 'for ball in range(4):\n    handle_ball()',
    },
    'unlock-lists': {
      id: 'unlock-lists',
      title: ui.guideListsUnlockTitle,
      body: ui.guideListsUnlockBody,
      snippet: 'plan = [1, 2, 3]\nfor target in plan:\n    choose_input(target)\n    drop_ball()',
    },
    'unlock-lists-phase2': {
      id: 'unlock-lists-phase2',
      title: ui.guideListsPhase2Title,
      body: ui.guideListsPhase2Body,
      snippet:
        'best = 0\nbest_input = 1\nfor i in range(3):\n    if bonus_map[i] > best:\n        best = bonus_map[i]\n        best_input = i + 1\nchoose_input(best_input)\ndrop_ball()',
    },
  }
}

function buildReferenceValues(
  gameState: GameState,
  ui: UiText,
): ReferenceValueItem[] {
  return [
    {
      id: 'lane_numbers',
      label: ui.referenceLaneNumbersLabel,
      description: ui.referenceLaneNumbersDescription,
    },
    ...(gameState.learnedTopicIds.includes('variables')
      ? [
          {
            id: 'portal_side',
            label: 'portal_side',
            description: ui.referencePortalSideDescription,
          },
        ]
      : []),
    ...(gameState.learnedTopicIds.includes('conditions')
      ? [
          {
            id: 'next_ball',
            label: 'next_ball',
            description: ui.referenceNextBallDescription,
          },
          {
            id: 'portal_ball',
            label: 'portal_ball',
            description: ui.referencePortalBallDescription,
          },
          {
            id: 'center_ball',
            label: 'center_ball',
            description: ui.referenceCenterBallDescription,
          },
          {
            id: 'negative_ball',
            label: 'negative_ball',
            description: ui.referenceNegativeBallDescription,
          },
        ]
      : []),
    ...(gameState.learnedTopicIds.includes('lists')
      ? [
          {
            id: 'bonus_map',
            label: 'bonus_map',
            description: ui.referenceBonusMapDescription,
          },
        ]
      : []),
  ]
}

function buildReferenceExamples(
  gameState: GameState,
  ui: UiText,
): ReferenceExampleItem[] {
  return [
    ...(gameState.learnedTopicIds.includes('variables')
      ? [
          {
            id: 'variables-example',
            label: ui.referenceExampleVariablesLabel,
            code: 'target = portal_side\nchoose_input(target)\ndrop_ball()',
          },
        ]
      : []),
    ...(gameState.learnedTopicIds.includes('conditions')
      ? [
          {
            id: 'conditions-example',
            label: ui.referenceExampleConditionsLabel,
            code:
              'if next_ball == negative_ball:\n    skip_ball()\nelse:\n    choose_input(portal_side)\n    drop_ball()',
          },
        ]
      : []),
    ...(gameState.learnedTopicIds.includes('functions')
      ? [
          {
            id: 'functions-example',
            label: ui.referenceExampleFunctionsLabel,
            code: 'follow_portal()',
          },
        ]
      : []),
    ...(gameState.learnedTopicIds.includes('loops')
      ? [
          {
            id: 'loops-example',
            label: ui.referenceExampleLoopsLabel,
            code:
              'for ball in range(3):\n    if next_ball == negative_ball:\n        skip_ball()\n        continue\n    follow_portal()',
          },
        ]
      : []),
    ...(gameState.learnedTopicIds.includes('lists')
      ? [
          {
            id: 'lists-example',
            label: ui.referenceExampleListsLabel,
            code:
              'best = 0\nbest_input = 1\nfor i in range(3):\n    if bonus_map[i] > best:\n        best = bonus_map[i]\n        best_input = i + 1\nchoose_input(best_input)\ndrop_ball()',
          },
        ]
      : []),
  ]
}

function App() {
  const [locale, setLocale] = useState<Locale>(() => getInitialLocale())
  const [gameState, setGameState] = useState(() =>
    loadGameState(createInitialGameState()),
  )
  const [selectedHelpEntryId, setSelectedHelpEntryId] =
    useState<HelpEntryId | null>(null)
  const [isHelpManuallyOpen, setIsHelpManuallyOpen] = useState(false)
  const [dismissedAutoHelpIds, setDismissedAutoHelpIds] = useState<HelpEntryId[]>(
    [],
  )
  const [pointsFlash, setPointsFlash] = useState(false)
  const [muted, setMutedState] = useState(() => isMuted())
  const [showWelcome, setShowWelcome] = useState(true)
  const [completionDismissed, setCompletionDismissed] = useState(false)
  const prevScoreRef = useRef(gameState.score)
  const prevBallCountRef = useRef(gameState.activeBalls.length)
  const autoRunTimerRef = useRef<number | null>(null)
  const [nextStepGlow, setNextStepGlow] = useState(false)

  const { ui, tasks, shopNodes, topics } = getLocaleContent(locale)
  const helpCatalog = buildHelpCatalog(ui)
  const hasReachedPhase2 = (topicId: TaskTopicId): boolean =>
    gameState.masteredTopicIds.includes(topicId) ||
    (gameState.currentTopicId === topicId && gameState.topicPhase >= 1)
  const helpEntryIds: HelpEntryId[] = [
    'game-intro',
    ...(gameState.onboardingPhase >= 1 ||
    gameState.learnedTopicIds.includes('variables')
      ? (['unlock-variables'] as const)
      : []),
    ...(hasReachedPhase2('variables')
      ? (['unlock-variables-phase2'] as const)
      : []),
    ...(gameState.learnedTopicIds.includes('conditions')
      ? (['unlock-conditions'] as const)
      : []),
    ...(hasReachedPhase2('conditions')
      ? (['unlock-conditions-phase2'] as const)
      : []),
    ...(gameState.learnedTopicIds.includes('functions')
      ? (['unlock-functions'] as const)
      : []),
    ...(hasReachedPhase2('functions')
      ? (['unlock-functions-phase2'] as const)
      : []),
    ...(gameState.learnedTopicIds.includes('loops')
      ? (['unlock-loops'] as const)
      : []),
    ...(hasReachedPhase2('loops')
      ? (['unlock-loops-phase2'] as const)
      : []),
    ...(gameState.learnedTopicIds.includes('lists')
      ? (['unlock-lists'] as const)
      : []),
    ...(hasReachedPhase2('lists')
      ? (['unlock-lists-phase2'] as const)
      : []),
  ]
  const forcedHelpEntryId: HelpEntryId | null =
    gameState.topicStage === 'onboarding' && gameState.onboardingPhase === 0
      ? 'game-intro'
      : gameState.topicStage === 'onboarding' && gameState.onboardingPhase === 1
        ? 'unlock-variables'
        : gameState.currentTopicId !== null &&
            gameState.topicStage === 'new_unlock_spotlight'
          ? getUnlockHelpEntryId(
              gameState.currentTopicId,
              gameState.topicPhase,
            )
          : null
  const showForcedHelp =
    forcedHelpEntryId !== null &&
    !dismissedAutoHelpIds.includes(forcedHelpEntryId)
  const activeHelpEntryId =
    showForcedHelp && selectedHelpEntryId === null
      ? forcedHelpEntryId
      : selectedHelpEntryId ?? helpEntryIds[helpEntryIds.length - 1] ?? null
  const helpEntries = helpEntryIds
    .map((entryId) => helpCatalog[entryId])
    .filter((entry): entry is HelpEntry => entry !== undefined)
  const isHelpOpen = isHelpManuallyOpen || showForcedHelp
  const activeTask =
    gameState.activeTaskId === null
      ? null
      : tasks.find((task) => task.id === gameState.activeTaskId) ?? null
  const shopIsAvailable = canOpenShop(gameState)
  const functionsUnlocked =
    gameState.unlocks.unlockedConstructs.includes('functions')
  const validationMessage = getProgramValidationMessage(
    gameState.programValidation,
    ui,
  )
  const helperValidationMessage = getProgramValidationMessage(
    gameState.helperProgramValidation,
    ui,
  )
  const lineUsageText = formatText(ui.editorLineUsageValue, {
    used: String(gameState.programValidation.executableLineCount),
    limit: String(gameState.unlocks.lineCapacity),
  })
  const helperUsageText = formatText(ui.helperEditorLineUsageValue, {
    used: String(gameState.helperProgramValidation.executableLineCount),
    limit: String(gameState.unlocks.helperLineCapacity),
  })
  const isProgramReady =
    gameState.programValidation.isValid &&
    (!functionsUnlocked || gameState.helperProgramValidation.isValid)
  const editorHelperText = gameState.unlocks.editorEditable
    ? ui.editorUnlockedDescription
    : ui.editorLockedDescription
  const editorFeedbackMessage = validationMessage
    ? validationMessage
    : gameState.programValidation.executionStepCount === 0
      ? (detectIfWithoutDrop(gameState.programSource)
        ? ui.programIfStuckMessage
        : ui.programZeroStepMessage)
      : ui.programReadyMessage
  const helperFeedbackMessage = helperValidationMessage
    ? helperValidationMessage
    : functionsUnlocked
      ? ui.helperProgramReadyMessage
      : null
  const editorFeedbackTone = validationMessage
    ? 'error'
    : gameState.programValidation.executionStepCount === 0
      ? 'warning'
      : 'success'
  const helperFeedbackTone = helperValidationMessage ? 'error' : 'success'
  const availableFunctions = [
    'drop_ball()',
    ...(gameState.unlocks.allowedCommands.includes('choose_input')
      ? ['choose_input(2)']
      : []),
    ...(gameState.unlocks.allowedCommands.includes('skip_ball')
      ? ['skip_ball()']
      : []),
    ...(functionsUnlocked ? ['follow_portal()'] : []),
  ]
  const availableStructures = [
    ...(gameState.unlocks.unlockedConstructs.includes('variables')
      ? ['target = portal_side']
      : []),
    ...(gameState.unlocks.unlockedConstructs.includes('if')
      ? ['if next_ball == negative_ball:']
      : []),
    ...(functionsUnlocked ? ['def follow_portal():'] : []),
    ...(gameState.unlocks.unlockedConstructs.includes('for')
      ? ['for ball in range(3):', 'continue']
      : []),
  ]
  const referenceValues = buildReferenceValues(gameState, ui)
  const referenceExamples = buildReferenceExamples(gameState, ui)
  const nextStep = buildNextStepModel(gameState, topics, ui)
  const previewCount = gameState.supportUpgradeIds.includes('queue_peek') ? 3 : 1
  // B1: During Conditions Phase 0 the engine forces the next ball to negative
  // when startProgramRun() runs. Mirror that here so the preview strip shows
  // what will actually drop instead of the random unforced value.
  const upcomingBallPreview = useMemo(() => {
    const raw = gameState.learnedTopicIds.includes('conditions')
      ? gameState.ballQueue.slice(
          gameState.ballQueueCursor,
          gameState.ballQueueCursor + previewCount,
        )
      : []
    if (
      gameState.currentTopicId === 'conditions' &&
      gameState.topicPhase === 0 &&
      raw.length > 0 &&
      raw[0] !== 'negative'
    ) {
      return ['negative' as const, ...raw.slice(1)]
    }
    return raw
  }, [
    gameState.learnedTopicIds,
    gameState.ballQueue,
    gameState.ballQueueCursor,
    gameState.currentTopicId,
    gameState.topicPhase,
    previewCount,
  ])
  // E3: memoize the props passed to PachinkoBoard so the React.memo wrapper
  // can short-circuit when nothing the board cares about has changed.
  const hasPortalOverchargeUpgrade =
    gameState.supportUpgradeIds.includes('portal_overcharge')
  // ui comes from a frozen Record<Locale, ...> in content.ts so its identity
  // is stable per locale; the React Compiler can't see that statically and
  // emits preserve-manual-memoization, hence the disable on the deps line.
  const boardProps = useMemo(
    () => ({
      ui,
      activeBalls: gameState.activeBalls,
      portalSide: gameState.moduleStates.board.portalSide,
      bonusMap: gameState.moduleStates.board.bonusMap,
      learnedTopicIds: gameState.learnedTopicIds,
      upcomingBalls: upcomingBallPreview,
      hasPortalOvercharge: hasPortalOverchargeUpgrade,
      currentTopicId: gameState.currentTopicId,
      masteredTopicIds: gameState.masteredTopicIds,
      topicPhase: gameState.topicPhase,
    }),
    [
      // eslint-disable-next-line react-hooks/preserve-manual-memoization
      ui,
      gameState.activeBalls,
      gameState.moduleStates.board.portalSide,
      gameState.moduleStates.board.bonusMap,
      gameState.learnedTopicIds,
      upcomingBallPreview,
      hasPortalOverchargeUpgrade,
      gameState.currentTopicId,
      gameState.masteredTopicIds,
      gameState.topicPhase,
    ],
  )
  const checkpointTasks = tasks.filter(
    (task) =>
      activeTask !== null &&
      task.kind === activeTask.kind &&
      task.topicId === activeTask.topicId,
  )
  const currentTaskIndex =
    activeTask === null ? null : gameState.checkpointIndex + 1
  const currentTaskTotal =
    activeTask === null
      ? null
      : gameState.activeCheckpointTaskIds.length || checkpointTasks.length
  const taskProgressText =
    currentTaskIndex !== null && currentTaskTotal !== null
      ? formatText(ui.challengeProgressValue, {
          current: String(currentTaskIndex),
          total: String(currentTaskTotal),
        })
      : null

  useEffect(() => {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, locale)
    // a11y: keep <html lang> in sync with the active language so
    // screen readers pronounce ET text with an Estonian voice (WCAG 3.1.2).
    document.documentElement.lang = locale
  }, [locale])

  // Persist game state on every change so progress survives reloads.
  // C2: skip while a run is in flight (the 50ms engine tick would thrash
  // localStorage and cause animation jank), and debounce other changes by
  // 500ms so rapid back-to-back updates collapse into one write. The post-run
  // state still gets saved when isRunning flips back to false.
  useEffect(() => {
    if (gameState.isRunning) {
      return
    }
    const timer = window.setTimeout(() => {
      saveGameState(gameState)
    }, 500)
    return () => window.clearTimeout(timer)
  }, [gameState])

  const handleResetGame = () => {
    if (!window.confirm(ui.resetGameConfirmMessage)) {
      return
    }
    clearGameState()
    setGameState(createInitialGameState())
    setSelectedHelpEntryId(null)
    setDismissedAutoHelpIds([])
    setCompletionDismissed(false)
    setShowWelcome(true)
  }

  // a11y: set a meaningful document title that reflects the active topic
  // (WCAG 2.4.2). Replaces the default Vite scaffold title.
  useEffect(() => {
    const baseTitle = ui.welcomeTitle
    const currentTopic =
      gameState.currentTopicId !== null
        ? topics.find((topic) => topic.id === gameState.currentTopicId) ?? null
        : null
    document.title =
      currentTopic !== null
        ? `${baseTitle}: ${currentTopic.title}`
        : baseTitle
  }, [gameState.currentTopicId, topics, ui.welcomeTitle])

  useEffect(() => {
    if (!gameState.isRunning && gameState.activeBalls.length === 0) {
      return
    }

    const intervalId = window.setInterval(() => {
      setGameState((currentState) =>
        advanceProgramRun(currentState, tasks, topics),
      )
    }, 50)

    return () => window.clearInterval(intervalId)
  }, [gameState.isRunning, gameState.activeBalls.length, tasks, topics])

  // Passive feeder ticker — only active when the default_feeder upgrade is
  // owned. Spawns one grey ball from input 2 every second without touching
  // the player's learning progress.
  const hasFeederUpgrade = gameState.supportUpgradeIds.includes('default_feeder')
  useEffect(() => {
    if (!hasFeederUpgrade) {
      return
    }

    const intervalId = window.setInterval(() => {
      setGameState((currentState) => spawnFeederBall(currentState, Date.now()))
    }, 250)

    return () => window.clearInterval(intervalId)
  }, [hasFeederUpgrade])

  // E1: animation tick is now owned by PachinkoBoard via useAnimationFrame.
  // The board self-renders at 60fps without invalidating the App tree.

  useEffect(() => {
    if (gameState.score !== prevScoreRef.current) {
      prevScoreRef.current = gameState.score
      // Flash + timer cleanup is the canonical "show feedback for N ms when a value
      // changes" pattern; the React Compiler hint here is a false positive.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPointsFlash(true)
      const timer = setTimeout(() => setPointsFlash(false), 600)
      return () => clearTimeout(timer)
    }
  }, [gameState.score])

  useEffect(() => {
    const currentCount = gameState.activeBalls.length
    if (currentCount > prevBallCountRef.current && prevBallCountRef.current > 0) {
      sfx.portalSplit()
    }
    prevBallCountRef.current = currentCount
  }, [gameState.activeBalls.length])

  // Auto-run: re-run after a delay when enabled and idle
  useEffect(() => {
    if (autoRunTimerRef.current !== null) {
      window.clearTimeout(autoRunTimerRef.current)
      autoRunTimerRef.current = null
    }

    const shouldAutoRun =
      gameState.autoRunEnabled &&
      !gameState.isRunning &&
      gameState.activeBalls.length === 0 &&
      gameState.activeTaskId === null &&
      gameState.topicStage !== 'checkpoint_ready' &&
      gameState.topicStage !== 'checkpoint_active' &&
      gameState.programValidation.isValid &&
      gameState.programValidation.executionStepCount > 0

    if (shouldAutoRun) {
      autoRunTimerRef.current = window.setTimeout(() => {
        autoRunTimerRef.current = null
        sfx.ballDrop()
        setGameState((currentState) => startProgramRun(currentState))
      }, 2000)
    }

    return () => {
      if (autoRunTimerRef.current !== null) {
        window.clearTimeout(autoRunTimerRef.current)
        autoRunTimerRef.current = null
      }
    }
  }, [
    gameState.autoRunEnabled,
    gameState.isRunning,
    gameState.activeBalls.length,
    gameState.activeTaskId,
    gameState.topicStage,
    gameState.programValidation.isValid,
    gameState.programValidation.executionStepCount,
  ])

  useEffect(() => {
    if (
      gameState.topicStage === 'topic_active' ||
      gameState.topicStage === 'checkpoint_ready'
    ) {
      // Same flash-with-timer pattern as the score chip; the React Compiler
      // hint here is a false positive.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setNextStepGlow(true)
      const timer = window.setTimeout(() => setNextStepGlow(false), 2400)
      return () => window.clearTimeout(timer)
    }
    setNextStepGlow(false)
    return undefined
  }, [gameState.topicStage])

  const showCompletion =
    gameState.topicStage === 'completed' &&
    gameState.masteredTopicIds.length >= 5 &&
    !completionDismissed

  const handleRunProgram = () => {
    sfx.ballDrop()
    setGameState((currentState) => startProgramRun(currentState))
  }

  const handleTaskResolved = (wasCorrect: boolean, task: GameTask) => {
    if (wasCorrect) {
      sfx.taskCorrect()
    } else {
      sfx.taskWrong()
    }
    setGameState((currentState) =>
      applyTaskResult(currentState, task, wasCorrect, tasks, topics),
    )
  }

  const handleProgramChange = (value: string) => {
    startTransition(() => {
      setGameState((currentState) => updateProgramSource(currentState, value))
    })
  }

  const handleHelperProgramChange = (value: string) => {
    startTransition(() => {
      setGameState((currentState) =>
        updateHelperProgramSource(currentState, value),
      )
    })
  }

  const handleChangeView = (view: 'play' | 'shop') => {
    setGameState((currentState) => setCurrentView(currentState, view))
  }

  const handlePurchaseNode = (nodeId: SupportUpgradeId) => {
    setGameState((currentState) => purchaseShopNode(currentState, nodeId))
  }

  const handleStartCheckpoint = () => {
    setGameState((currentState) => startCheckpoint(currentState))
  }

  const handleResumeCheckpoint = () => {
    setGameState((currentState) => resumeActiveCheckpointTask(currentState))
  }

  const handleCloseTask = (mainAnswer: string, helperAnswer: string) => {
    setGameState((currentState) =>
      pauseActiveTask(currentState, mainAnswer, helperAnswer),
    )
  }

  const handleToggleAutoRun = () => {
    setGameState((currentState) => toggleAutoRun(currentState))
  }

  const handleCloseHelp = () => {
    if (forcedHelpEntryId !== null) {
      setDismissedAutoHelpIds((currentIds) =>
        currentIds.includes(forcedHelpEntryId)
          ? currentIds
          : [...currentIds, forcedHelpEntryId],
      )
    }

    if (
      forcedHelpEntryId !== null &&
      gameState.currentTopicId !== null &&
      gameState.topicStage === 'new_unlock_spotlight'
    ) {
      setGameState((currentState) => dismissUnlockSpotlight(currentState))
    }

    setIsHelpManuallyOpen(false)
    setSelectedHelpEntryId(null)
  }

  const handleToggleHelp = () => {
    if (isHelpOpen) {
      handleCloseHelp()
      return
    }

    setSelectedHelpEntryId(helpEntryIds[helpEntryIds.length - 1] ?? null)
    setIsHelpManuallyOpen(true)
  }

  const handleSelectHelpEntry = (entryId: string) => {
    setSelectedHelpEntryId(entryId as HelpEntryId)
  }

  return (
    <main className="app-shell">
      <section className="app-topbar">
        <div className="topbar-left">
          <nav className="view-tabs" aria-label="Primary">
            <button
              className={`view-tab${gameState.currentView === 'play' ? ' active' : ''}`}
              onClick={() => handleChangeView('play')}
              type="button"
              disabled={gameState.isRunning}
            >
              {ui.playTabLabel}
            </button>
            <button
              className={`view-tab${gameState.currentView === 'shop' ? ' active' : ''}`}
              onClick={() => handleChangeView('shop')}
              type="button"
              disabled={gameState.isRunning || !shopIsAvailable}
            >
              {ui.shopTabLabel}
            </button>
          </nav>
          <div className={`points-chip${pointsFlash ? ' flash' : ''}`} aria-label={ui.pointsChipLabel}>
            <span className="points-chip-icon" aria-hidden="true" />
            <span>{ui.pointsChipLabel}</span>
            <strong>{gameState.score}</strong>
          </div>
        </div>

        <div className="language-switcher" aria-label={ui.languageLabel}>
          <span className="language-label">{ui.languageLabel}</span>
          <button
            className={`language-button${locale === 'et' ? ' active' : ''}`}
            onClick={() => setLocale('et')}
            type="button"
            aria-pressed={locale === 'et'}
          >
            {ui.estonianLabel}
          </button>
          <button
            className={`language-button${locale === 'en' ? ' active' : ''}`}
            onClick={() => setLocale('en')}
            type="button"
            aria-pressed={locale === 'en'}
          >
            {ui.englishLabel}
          </button>
        </div>

        <div className="language-switcher" aria-label={ui.muteLabel}>
          <span className="language-label">{ui.muteLabel}</span>
          <button
            className={`language-button${!muted ? ' active' : ''}`}
            onClick={() => {
              setMuted(!muted)
              setMutedState(!muted)
            }}
            type="button"
            aria-pressed={!muted}
          >
            {muted ? ui.muteOn : ui.muteOff}
          </button>
        </div>

        <div className="language-switcher">
          <button
            className="language-button reset-button"
            onClick={handleResetGame}
            type="button"
            disabled={gameState.isRunning}
            aria-label={ui.resetGameButtonLabel}
          >
            {ui.resetGameButtonLabel}
          </button>
        </div>
      </section>

      {gameState.currentView === 'play' ? (
        <section className="play-panel">
          <div className="editor-column">
            <ProgramEditor
              code={gameState.programSource}
              title={ui.editorTitle}
              variant="main"
              ui={ui}
              isEditable={gameState.unlocks.editorEditable && !gameState.isRunning}
              isUnlocked={gameState.unlocks.editorEditable}
              isHighlighted={false}
              activeLineNumber={gameState.activeLineNumber}
              lineUsageText={lineUsageText}
              helperText={editorHelperText}
              feedbackMessage={editorFeedbackMessage}
              feedbackTone={editorFeedbackTone}
              onChange={handleProgramChange}
            />

            {functionsUnlocked ? (
              <ProgramEditor
                code={gameState.helperProgramSource}
                title={ui.helperEditorTitle}
                variant="helper"
                ui={ui}
                isEditable={!gameState.isRunning}
                isUnlocked
                isHighlighted={false}
                activeLineNumber={null}
                lineUsageText={helperUsageText}
                helperText={ui.helperEditorUnlockedDescription}
                feedbackMessage={helperFeedbackMessage}
                feedbackTone={helperFeedbackTone}
                onChange={handleHelperProgramChange}
              />
            ) : null}

            <AvailableSyntaxCard
              ui={ui}
              functions={availableFunctions}
              structures={availableStructures}
              referenceValues={referenceValues}
              examples={referenceExamples}
            />
          </div>

          <div className="utility-column">
            <NextStepCard
              ui={ui}
              title={nextStep.title}
              body={nextStep.body}
              stageLabel={nextStep.stageLabel}
              progressText={nextStep.progressText}
              progressValue={nextStep.progressValue}
              actionLabel={nextStep.actionLabel}
              onAction={
                nextStep.actionLabel === null
                  ? null
                  : gameState.topicStage === 'checkpoint_active'
                    ? handleResumeCheckpoint
                    : handleStartCheckpoint
              }
              glow={nextStepGlow}
            />

            <aside className="controls">
              <p className="panel-kicker">{ui.runPanelTitle}</p>
              <button
                className="run-button"
                onClick={handleRunProgram}
                disabled={
                  activeTask !== null ||
                  gameState.isRunning ||
                  !isProgramReady
                }
                type="button"
              >
                {gameState.isRunning ? ui.runButtonRunning : ui.runButton}
              </button>
              {gameState.masteredTopicIds.includes('loops') && (
                <button
                  className={`auto-run-toggle${gameState.autoRunEnabled ? ' active' : ''}`}
                  onClick={handleToggleAutoRun}
                  type="button"
                >
                  {gameState.autoRunEnabled ? ui.autoRunToggleOn : ui.autoRunToggleOff}
                </button>
              )}
              {gameState.lastRunTip !== null && !gameState.isRunning ? (
                <p className="run-tip">
                  {ui[gameState.lastRunTip as keyof typeof ui] ?? gameState.lastRunTip}
                </p>
              ) : null}
            </aside>

            <PachinkoBoard {...boardProps} />

          </div>
        </section>
      ) : (
        <ShopTree
          gameState={gameState}
          shopNodes={shopNodes}
          ui={ui}
          onPurchase={handlePurchaseNode}
        />
      )}

      <TaskModal
        key={activeTask?.id ?? 'no-task'}
        task={activeTask}
        ui={ui}
        progressText={taskProgressText}
        pausedAnswer={
          activeTask ? gameState.pausedTaskAnswers[activeTask.id] : undefined
        }
        onResolved={handleTaskResolved}
        onClose={handleCloseTask}
        onValidateWrite={(answer, task, helperAnswer) => {
          if (!task.writeValidation) {
            return { passed: false, errorCode: 'parse_error' as const }
          }
          return validateWriteTask(answer, task.writeValidation, gameState, helperAnswer)
        }}
      />

      <HelpCenter
        ui={ui}
        entries={helpEntries}
        activeEntryId={activeHelpEntryId}
        isOpen={isHelpOpen}
        hasUnread={false}
        onToggle={handleToggleHelp}
        onClose={handleCloseHelp}
        onSelect={handleSelectHelpEntry}
      />

      {showWelcome && (
        <WelcomeScreen ui={ui} onStart={() => setShowWelcome(false)} />
      )}

      {showCompletion && (
        <CompletionScreen
          ui={ui}
          masteredCount={gameState.masteredTopicIds.length}
          solvedCount={gameState.solvedTaskIds.length}
          score={gameState.score}
          onKeepPlaying={() => setCompletionDismissed(true)}
        />
      )}
    </main>
  )
}

export default App
