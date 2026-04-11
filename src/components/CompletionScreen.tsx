import { formatText } from '../content'
import type { UiText } from '../types'

type CompletionScreenProps = {
  ui: UiText
  masteredCount: number
  solvedCount: number
  score: number
  onKeepPlaying: () => void
}

export function CompletionScreen({
  ui,
  masteredCount,
  solvedCount,
  score,
  onKeepPlaying,
}: CompletionScreenProps) {
  return (
    <div className="welcome-overlay">
      <div className="welcome-card">
        <h1 className="welcome-title">{ui.completionTitle}</h1>
        <p className="completion-subtitle">{ui.completionSubtitle}</p>
        <ul className="completion-stats">
          <li>{formatText(ui.completionTopicsStat, { count: String(masteredCount) })}</li>
          <li>{formatText(ui.completionTasksStat, { count: String(solvedCount) })}</li>
          <li>{formatText(ui.completionPointsStat, { count: String(score) })}</li>
        </ul>
        <button className="welcome-start-button" onClick={onKeepPlaying} type="button">
          {ui.completionKeepPlaying}
        </button>
      </div>
    </div>
  )
}
