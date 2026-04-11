import { memo, useEffect, useState } from 'react'
import { formatText } from '../content'
import {
  BOARD_BUCKET_BOTTOM,
  BOARD_BUCKET_TOP,
  BOARD_BUCKETS,
  BOARD_MAIN_INPUT_X,
  BOARD_PIN_ROWS,
  BOARD_PORTALS,
  BOARD_VIEWBOX,
  getBallRenderState,
} from '../game/pachinko'
import type {
  ActiveBall,
  BallType,
  PortalSide,
  TaskTopicId,
  UiText,
} from '../types'

type PachinkoBoardProps = {
  ui: UiText
  activeBalls: ActiveBall[]
  portalSide: PortalSide
  bonusMap: number[]
  learnedTopicIds: TaskTopicId[]
  upcomingBalls: BallType[]
  hasPortalOvercharge: boolean
  currentTopicId: TaskTopicId | null
  masteredTopicIds: TaskTopicId[]
  topicPhase: number
}

// E1: requestAnimationFrame-based animation owned by the board itself, so the
// 60fps tick only re-renders PachinkoBoard instead of the entire App tree.
// Browser throttles rAF when the tab is hidden, which is the right behaviour.
function useAnimationFrame(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) {
      return
    }
    let raf = 0
    const loop = () => {
      setNow(Date.now())
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [active])
  return now
}

function getPortalChildCountForBall(
  ballType: BallType,
  hasPortalOvercharge: boolean,
): number {
  const base = ballType === 'portal' ? 4 : 2
  return base + (hasPortalOvercharge ? 1 : 0)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function getLaneLabel(lane: PortalSide, ui: UiText): string {
  return lane === 1
    ? `portal_side = 1 (${ui.boardLaneLeft})`
    : `portal_side = 3 (${ui.boardLaneRight})`
}

function getBucketPath(centerX: number): string {
  const left = centerX - 20
  const right = centerX + 20
  const bottom = BOARD_BUCKET_BOTTOM
  const top = BOARD_BUCKET_TOP

  return `M ${left} ${top} L ${left} ${bottom} L ${right} ${bottom} L ${right} ${top}`
}

function getScoreLineText(
  kind: ActiveBall['scoreBreakdown'][number]['kind'],
  value: number,
  ui: UiText,
): string {
  switch (kind) {
    case 'bucket':
      return `${value} ${ui.boardScoreBucketLabel}`
    case 'center_bonus':
      return `+${value} ${ui.boardScoreCenterBonusLabel}`
    case 'negative_penalty':
      return `-${value} ${ui.boardScoreNegativePenaltyLabel}`
    case 'total':
      return `= ${value} ${ui.boardScoreTotalLabel}`
    default:
      return String(value)
  }
}

function getPortalDiamondPath(x: number, y: number, r: number): string {
  return `M ${x} ${y - r} L ${x + r} ${y} L ${x} ${y + r} L ${x - r} ${y} Z`
}

function getBallTypeLabel(ballType: BallType, ui: UiText): string {
  switch (ballType) {
    case 'center':
      return ui.boardBallTypeCenter
    case 'negative':
      return ui.boardBallTypeNegative
    case 'portal':
    default:
      return ui.boardBallTypePortal
  }
}

function PachinkoBoardComponent({
  ui,
  activeBalls,
  portalSide,
  bonusMap,
  learnedTopicIds,
  upcomingBalls,
  hasPortalOvercharge,
  currentTopicId,
  masteredTopicIds,
  topicPhase,
}: PachinkoBoardProps) {
  // E1: self-owned animation tick, only active while balls are in flight.
  const now = useAnimationFrame(activeBalls.length > 0)
  const showPortalState = learnedTopicIds.includes('variables')
  const showPreview = learnedTopicIds.includes('conditions') && upcomingBalls.length > 0
  // B2: bonus_map multipliers only show once the player reaches Lists Phase 2
  // (where the spotlight teaches what the numbers mean) or after Lists is
  // mastered (so they remain visible in late game).
  const showBonusMap =
    (currentTopicId === 'lists' && topicPhase === 1) ||
    masteredTopicIds.includes('lists')

  // a11y: visually-hidden live region summarising current board state for
  // screen readers (WCAG 1.1.1). The SVG itself is aria-hidden because its
  // pin/path geometry is not meaningful to a non-visual user; instead we
  // describe the parts that change: portal side, bonus map, upcoming balls,
  // and how many balls are currently in flight.
  const boardStateSummaryParts: string[] = []
  if (showPortalState) {
    boardStateSummaryParts.push(getLaneLabel(portalSide, ui))
  }
  if (showBonusMap && bonusMap.length === 3) {
    boardStateSummaryParts.push(`bonus_map = [${bonusMap.join(', ')}]`)
  }
  if (showPreview) {
    const previewLabels = upcomingBalls
      .map((ballType) => getBallTypeLabel(ballType, ui))
      .join(', ')
    boardStateSummaryParts.push(`next_ball: ${previewLabels}`)
  }
  if (activeBalls.length > 0) {
    boardStateSummaryParts.push(`${activeBalls.length} active`)
  }
  const boardStateSummary = boardStateSummaryParts.join('. ')

  return (
    <section className="board-shell" aria-label={ui.boardTitle}>
      <div
        className="visually-hidden"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {boardStateSummary}
      </div>
      <div className="board-header">
        <div>
          <p className="panel-kicker">{ui.boardTitle}</p>
          <p className="board-subtitle">{ui.boardSubtitle}</p>
        </div>
        <div className="board-header-chips">
          {showPortalState ? (
            <div className={`board-risk portal-${portalSide}`}>
              <span>{ui.boardActivePortalLabel}</span>
              <strong>{getLaneLabel(portalSide, ui)}</strong>
            </div>
          ) : null}
        </div>
      </div>

      {showPreview ? (
        <div className="board-preview-strip" aria-label={ui.boardUpcomingBallsLabel}>
          <span className="board-preview-label">
            {upcomingBalls.length === 1 ? ui.boardNextBallLabel : ui.boardUpcomingBallsLabel}
          </span>
          <div className="board-preview-list">
            {upcomingBalls.map((ballType, index) => (
              <span
                className={`board-preview-pill type-${ballType}`}
                key={`${ballType}-${index}`}
              >
                <span className="board-preview-dot" aria-hidden="true" />
                {getBallTypeLabel(ballType, ui)}
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <div className="board-stage">
        <svg
          aria-hidden="true"
          className="board-svg"
          viewBox={`0 0 ${BOARD_VIEWBOX.width} ${BOARD_VIEWBOX.height}`}
        >
          <rect className="board-zone" height="304" rx="28" width="138" x="20" y="28" />
          <rect className="board-zone" height="304" rx="28" width="144" x="158" y="28" />
          <rect className="board-zone" height="304" rx="28" width="138" x="302" y="28" />

          <g className="board-launchers">
            <text className="board-overlay-label" textAnchor="middle" x="230" y="18">
              {ui.boardMainLauncherLabel}
            </text>
            {[1, 2, 3].map((aim) => {
              const slot = (aim - 1) as 0 | 1 | 2
              const multiplier = bonusMap[slot] ?? 1
              const isHot =
                showBonusMap && multiplier === Math.max(...bonusMap)
              return (
                <g key={`main-input-${aim}`}>
                  <circle
                    className="board-launcher-cap"
                    cx={BOARD_MAIN_INPUT_X[aim as 1 | 2 | 3]}
                    cy="34"
                    r="11"
                  />
                  <text
                    className="board-launcher-label"
                    textAnchor="middle"
                    x={BOARD_MAIN_INPUT_X[aim as 1 | 2 | 3]}
                    y="39"
                  >
                    {aim}
                  </text>
                  {showBonusMap ? (
                    <text
                      className={`board-bonus-multiplier${isHot ? ' hot' : ''}`}
                      textAnchor="middle"
                      x={BOARD_MAIN_INPUT_X[aim as 1 | 2 | 3]}
                      y="58"
                    >
                      ×{multiplier}
                    </text>
                  ) : null}
                </g>
              )
            })}
          </g>

          {showPortalState ? (
            (() => {
              const portal = BOARD_PORTALS[portalSide]

              return (
                <g className={`board-portal side-${portalSide} active`}>
                  <path className="board-portal-glow" d={getPortalDiamondPath(portal.x, portal.y, 18)} />
                  <path className="board-portal-ring" d={getPortalDiamondPath(portal.x, portal.y, 14)} />
                  <path className="board-portal-core" d={getPortalDiamondPath(portal.x, portal.y, 8)} />
                  <text
                    className="board-portal-label"
                    textAnchor="middle"
                    x={portal.x}
                    y={portal.y + 4}
                  >
                    {portalSide === 1 ? '\u25C0' : '\u25B6'}
                  </text>
                </g>
              )
            })()
          ) : null}

          {BOARD_PIN_ROWS.flat().map((pin, index) => (
            <circle
              className="board-pin"
              cx={pin.x}
              cy={pin.y}
              key={`${pin.x}-${pin.y}-${index}`}
              r="4.7"
            />
          ))}

          {BOARD_BUCKETS.map((bucket) => (
            <g key={bucket.id}>
              <path className="board-bucket-shape" d={getBucketPath(bucket.x)} />
              <text
                className="board-bucket-points"
                textAnchor="middle"
                x={bucket.x}
                y={BOARD_BUCKET_TOP + 34}
              >
                {bucket.points}
              </text>
            </g>
          ))}

          {activeBalls.map((ball) => {
            const renderState = getBallRenderState(ball, now)
            const breakdownX = clamp(renderState.x, 90, BOARD_VIEWBOX.width - 90)
            const breakdownWidth = 112
            const breakdownHeight = 18 + ball.scoreBreakdown.length * 13
            const breakdownY = clamp(renderState.y - 78 - breakdownHeight / 2, 52, 188)

            return (
              <g key={ball.id}>
                {ball.spawnKind === 'portal' ? (
                  <g opacity={renderState.opacity}>
                    <circle
                      className="board-ball portal-child"
                      cx={renderState.x}
                      cy={renderState.y}
                      r={renderState.scale * 6.7}
                    />
                    <circle
                      className={`board-ball-inner source-${ball.source} type-${ball.ballType}`}
                      cx={renderState.x}
                      cy={renderState.y}
                      r={renderState.scale * 5.1}
                    />
                  </g>
                ) : (
                  <circle
                    className={`board-ball source-${ball.source} type-${ball.ballType}`}
                    cx={renderState.x}
                    cy={renderState.y}
                    opacity={renderState.opacity}
                    r={renderState.scale * 6.1}
                  />
                )}

                {ball.state === 'canceled' && ball.triggeredPortal ? (
                  <g className="board-portal-popup" opacity={renderState.opacity}>
                    <circle
                      className="board-portal-burst"
                      cx={renderState.x}
                      cy={renderState.y}
                      r="15"
                    />
                    <text textAnchor="middle" x={renderState.x} y={renderState.y - 22}>
                      {formatText(ui.boardPortalSplitLabel, {
                        count: String(
                          getPortalChildCountForBall(ball.ballType, hasPortalOvercharge),
                        ),
                      })}
                    </text>
                  </g>
                ) : null}

                {ball.state === 'settled' && ball.scoreBreakdown.length > 0 ? (
                  <g className="board-score-breakdown">
                    <rect
                      height={breakdownHeight}
                      rx="11"
                      width={breakdownWidth}
                      x={breakdownX - breakdownWidth / 2}
                      y={breakdownY}
                    />
                    {ball.scoreBreakdown.map((line, index) => (
                      <text
                        className={`board-score-line ${line.kind}`}
                        key={`${ball.id}-${line.kind}-${index}`}
                        textAnchor="middle"
                        x={breakdownX}
                        y={breakdownY + 16 + index * 13}
                      >
                        {getScoreLineText(line.kind, line.value, ui)}
                      </text>
                    ))}
                  </g>
                ) : null}
              </g>
            )
          })}
        </svg>
      </div>
    </section>
  )
}

// E2: memoize PachinkoBoard so the parent App's frequent re-renders (game
// state advance, score flash, etc.) do not trigger a full SVG re-render
// unless the props actually change. The default shallow comparator is
// sufficient because the parent already memoizes array props.
export const PachinkoBoard = memo(PachinkoBoardComponent)
