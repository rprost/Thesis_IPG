import { useEffect, useState } from 'react'
import { formatText } from '../content'
import type {
  GameTask,
  ProgramFeatureUsage,
  TaskArchetype,
  UiText,
  WriteTaskResult,
} from '../types'

type TaskModalProps = {
  task: GameTask | null
  ui: UiText
  progressText: string | null
  pausedAnswer?: { main: string; helper: string }
  onResolved: (wasCorrect: boolean, task: GameTask) => void
  onValidateWrite?: (answer: string, task: GameTask, helperAnswer?: string) => WriteTaskResult
  onClose?: (mainAnswer: string, helperAnswer: string) => void
}

type TaskFeedback = {
  title: string
  description: string
  wasCorrect: boolean
}

function getArchetypeLabel(archetype: TaskArchetype, ui: UiText): string {
  switch (archetype) {
    case 'read':
      return ui.taskReadLabel
    case 'choose':
      return ui.taskChooseLabel
    case 'repair':
      return ui.taskRepairLabel
    case 'trace':
      return ui.taskTraceLabel
    case 'combine':
      return ui.taskCombineLabel
    case 'write':
      return ui.taskWriteLabel
    default:
      return ui.taskReadLabel
  }
}

function getFeatureLabel(
  feature: keyof ProgramFeatureUsage,
  ui: UiText,
): string {
  switch (feature) {
    case 'usedVariables':
      return ui.taskWriteFeatureUsedVariables
    case 'usedChooseInput':
      return ui.taskWriteFeatureUsedChooseInput
    case 'usedIf':
      return ui.taskWriteFeatureUsedIf
    case 'usedHelperCall':
      return ui.taskWriteFeatureUsedHelperCall
    case 'usedFor':
      return ui.taskWriteFeatureUsedFor
    default:
      return feature
  }
}

function getWriteErrorMessage(result: WriteTaskResult, ui: UiText): string {
  switch (result.errorCode) {
    case 'parse_error':
      if (result.detail === 'too_few_lines') {
        return ui.taskWriteTooFewLines
      }
      return ui.taskWriteParseError
    case 'missing_feature': {
      const label = result.detail
        ? getFeatureLabel(result.detail as keyof ProgramFeatureUsage, ui)
        : ''
      return formatText(ui.taskWriteMissingFeature, { detail: label })
    }
    case 'missing_keyword':
      return formatText(ui.taskWriteMissingKeyword, {
        detail: result.detail ?? '',
      })
    default:
      return ''
  }
}

export function TaskModal({
  task,
  ui,
  progressText,
  pausedAnswer,
  onResolved,
  onValidateWrite,
  onClose,
}: TaskModalProps) {
  const [selectedOption, setSelectedOption] = useState<number | null>(null)
  const [writeAnswer, setWriteAnswer] = useState(pausedAnswer?.main ?? '')
  const [helperWriteAnswer, setHelperWriteAnswer] = useState(
    pausedAnswer?.helper ?? '',
  )
  const [feedback, setFeedback] = useState<TaskFeedback | null>(null)
  const [showHints, setShowHints] = useState(false)

  // Reset state when task switches
  const taskId = task?.id ?? null
  useEffect(() => {
    setSelectedOption(null)
    setWriteAnswer(pausedAnswer?.main ?? '')
    setHelperWriteAnswer(pausedAnswer?.helper ?? '')
    setFeedback(null)
    setShowHints(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId])

  if (task === null) {
    return null
  }

  const isWriteTask = task.archetype === 'write'
  const isSplitWrite = isWriteTask && (task.writeValidation?.splitEditor === true)
  const canClose = onClose !== undefined && task.kind !== 'onboarding'

  const handleClose = () => {
    if (onClose === undefined) return
    onClose(writeAnswer, helperWriteAnswer)
  }

  const handleSubmit = () => {
    if (isWriteTask) {
      if (writeAnswer.trim() === '' || onValidateWrite === undefined) {
        return
      }
      if (isSplitWrite && helperWriteAnswer.trim() === '') {
        return
      }

      const result = onValidateWrite(
        writeAnswer,
        task,
        isSplitWrite ? helperWriteAnswer : undefined,
      )

      if (result.passed) {
        setFeedback({
          title: ui.correctTitle,
          description: task.successMessage,
          wasCorrect: true,
        })
      } else {
        const errorDetail = getWriteErrorMessage(result, ui)
        setFeedback({
          title: ui.incorrectTitle,
          description: errorDetail || task.failureMessage,
          wasCorrect: false,
        })
        setShowHints(true)
      }
      return
    }

    if (selectedOption === null) {
      return
    }

    const wasCorrect = selectedOption === task.correctOption

    setFeedback({
      title: wasCorrect ? ui.correctTitle : ui.incorrectTitle,
      description: wasCorrect ? task.successMessage : task.failureMessage,
      wasCorrect,
    })

    if (!wasCorrect) {
      setShowHints(true)
    }
  }

  const handleContinue = () => {
    if (feedback === null) {
      return
    }

    onResolved(feedback.wasCorrect, task)

    if (!feedback.wasCorrect) {
      setSelectedOption(null)
      setFeedback(null)
    }
  }

  const canSubmit = isWriteTask
    ? writeAnswer.trim() !== '' && (!isSplitWrite || helperWriteAnswer.trim() !== '')
    : selectedOption !== null

  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="task-title"
      >
        <div className="task-modal-header">
          <div>
            <p className="modal-kicker">{ui.challengeLabel}</p>
            <h2 id="task-title">{task.title}</h2>
          </div>
          <div className="task-modal-badges">
            <span className="task-modal-badge">
              {getArchetypeLabel(task.archetype, ui)}
            </span>
            {task.subTopic ? (
              <span className="task-modal-badge subdued">{task.subTopic}</span>
            ) : null}
            {progressText !== null ? (
              <span className="task-modal-badge subdued">{progressText}</span>
            ) : null}
          </div>
          {canClose ? (
            <button
              type="button"
              className="task-modal-close"
              aria-label={ui.taskCloseButton}
              onClick={handleClose}
            >
              ✕
            </button>
          ) : null}
        </div>

        <p className="modal-question">{task.question}</p>

        {task.code ? (
          <pre className="modal-code">
            <code>{task.code}</code>
          </pre>
        ) : null}

        <div className="task-hint-toggle-row">
          <button
            className="ghost-button task-hint-toggle"
            onClick={() => setShowHints((current) => !current)}
            type="button"
          >
            {showHints ? ui.taskHideHintButton : ui.taskShowHintButton}
          </button>
        </div>

        {showHints ? (
          <div className="task-guidance">
            {task.boardHint ? (
              <article className="task-guidance-card">
                <span>{ui.taskBoardHintLabel}</span>
                <p>{task.boardHint}</p>
              </article>
            ) : null}
            {isWriteTask && task.writeHint ? (
              <article className="task-guidance-card">
                <span>{ui.taskAvailableConstructsLabel}</span>
                <p>{task.writeHint}</p>
              </article>
            ) : null}
          </div>
        ) : null}

        {isWriteTask ? (
          <div className={`write-task-editor${isSplitWrite ? ' split' : ''}`}>
            {isSplitWrite ? (
              <label className="write-task-label">{ui.editorTitle}:</label>
            ) : null}
            <textarea
              className="write-task-textarea"
              aria-label={isSplitWrite ? ui.editorTitle : task.question}
              value={writeAnswer}
              onChange={(event) => setWriteAnswer(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Tab') {
                  event.preventDefault()
                  const ta = event.currentTarget
                  const start = ta.selectionStart
                  const end = ta.selectionEnd
                  const indent = '    '
                  const updated =
                    writeAnswer.substring(0, start) +
                    indent +
                    writeAnswer.substring(end)
                  setWriteAnswer(updated)
                  requestAnimationFrame(() => {
                    ta.selectionStart = ta.selectionEnd =
                      start + indent.length
                  })
                }
              }}
              placeholder={ui.taskWritePlaceholder}
              rows={isSplitWrite ? 3 : 5}
              spellCheck={false}
              autoComplete="off"
            />
            {isSplitWrite ? (
              <>
                <label className="write-task-label">{ui.helperEditorTitle}:</label>
                <textarea
                  className="write-task-textarea"
                  aria-label={ui.helperEditorTitle}
                  value={helperWriteAnswer}
                  onChange={(event) => setHelperWriteAnswer(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Tab') {
                      event.preventDefault()
                      const ta = event.currentTarget
                      const start = ta.selectionStart
                      const end = ta.selectionEnd
                      const indent = '    '
                      const updated =
                        helperWriteAnswer.substring(0, start) +
                        indent +
                        helperWriteAnswer.substring(end)
                      setHelperWriteAnswer(updated)
                      requestAnimationFrame(() => {
                        ta.selectionStart = ta.selectionEnd =
                          start + indent.length
                      })
                    }
                  }}
                  placeholder={ui.taskWritePlaceholder}
                  rows={4}
                  spellCheck={false}
                  autoComplete="off"
                />
              </>
            ) : null}
          </div>
        ) : (
          <div className="options-list">
            {task.options.map((option, index) => {
              const isSelected = selectedOption === index

              return (
                <label
                  className={`option-card${isSelected ? ' selected' : ''}`}
                  key={`${task.id}-${index}`}
                >
                  <input
                    type="radio"
                    name={task.id}
                    checked={isSelected}
                    onChange={() => setSelectedOption(index)}
                  />
                  {option.includes('\n') ? (
                    <pre className="option-code"><code>{option}</code></pre>
                  ) : (
                    <span>{option}</span>
                  )}
                </label>
              )
            })}
          </div>
        )}

        {feedback !== null ? (
          <div
            className={`feedback-box ${feedback.wasCorrect ? 'success' : 'error'}`}
          >
            <strong>{feedback.title}</strong>
            <p>{feedback.description}</p>
            <button className="secondary-button" onClick={handleContinue} type="button">
              {feedback.wasCorrect ? ui.continueButton : ui.retryButton}
            </button>
          </div>
        ) : (
          <button
            className="secondary-button"
            onClick={handleSubmit}
            disabled={!canSubmit}
            type="button"
          >
            {ui.submitButton}
          </button>
        )}
      </div>
    </div>
  )
}
