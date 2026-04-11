import { useRef } from 'react'
import { useDialog } from '../hooks/useDialog'
import type { UiText } from '../types'

type WelcomeScreenProps = {
  ui: UiText
  onStart: () => void
}

export function WelcomeScreen({ ui, onStart }: WelcomeScreenProps) {
  const cardRef = useRef<HTMLDivElement | null>(null)
  const startButtonRef = useRef<HTMLButtonElement | null>(null)
  useDialog({
    isOpen: true,
    onClose: onStart,
    containerRef: cardRef,
    initialFocusRef: startButtonRef,
  })

  return (
    <div className="welcome-overlay">
      <div
        ref={cardRef}
        className="welcome-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-title"
      >
        <h1 className="welcome-title" id="welcome-title">
          {ui.welcomeTitle}
        </h1>
        <ul className="welcome-bullets">
          <li>{ui.welcomeBullet1}</li>
          <li>{ui.welcomeBullet2}</li>
          <li>{ui.welcomeBullet3}</li>
        </ul>
        <button
          ref={startButtonRef}
          className="welcome-start-button"
          onClick={onStart}
          type="button"
        >
          {ui.welcomeStartButton}
        </button>
      </div>
    </div>
  )
}
