import { useEffect, useRef, type RefObject } from 'react'

type UseDialogOptions = {
  isOpen: boolean
  onClose: () => void
  containerRef: RefObject<HTMLElement | null>
  initialFocusRef?: RefObject<HTMLElement | null>
}

// Module-level refcount so stacked dialogs don't clobber each other's
// previousOverflow snapshot. The first dialog to open captures the original
// overflow; the last dialog to close restores it.
let dialogOpenCount = 0
let originalBodyOverflow = ''

/**
 * Wires modal dialog accessibility behaviour onto an existing container:
 * - Locks body scroll while open
 * - Closes on Escape
 * - Moves focus into the dialog on open (initialFocusRef or first focusable)
 * - Restores focus to the previously-focused element on close
 * - Traps Tab / Shift+Tab focus inside the dialog
 *
 * The container must already render with the appropriate ARIA attributes
 * (`role="dialog"`, `aria-modal="true"`, `aria-labelledby`).
 */
export function useDialog({
  isOpen,
  onClose,
  containerRef,
  initialFocusRef,
}: UseDialogOptions): void {
  const previouslyFocusedRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!isOpen) {
      return
    }

    previouslyFocusedRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null

    if (dialogOpenCount === 0) {
      originalBodyOverflow = document.body.style.overflow
    }
    dialogOpenCount += 1
    document.body.style.overflow = 'hidden'

    const focusTarget =
      initialFocusRef?.current ??
      containerRef.current?.querySelector<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ) ??
      null
    focusTarget?.focus()

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
        return
      }
      if (event.key !== 'Tab') {
        return
      }
      const container = containerRef.current
      if (container === null) {
        return
      }
      const focusables = Array.from(
        container.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(
        (element) =>
          !element.hasAttribute('aria-hidden') ||
          element.getAttribute('aria-hidden') === 'false',
      )
      if (focusables.length === 0) {
        event.preventDefault()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      const active = document.activeElement
      if (event.shiftKey) {
        if (active === first || !container.contains(active)) {
          event.preventDefault()
          last.focus()
        }
      } else {
        if (active === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown)

    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      dialogOpenCount = Math.max(0, dialogOpenCount - 1)
      if (dialogOpenCount === 0) {
        document.body.style.overflow = originalBodyOverflow
      }
      const previouslyFocused = previouslyFocusedRef.current
      if (previouslyFocused !== null && document.body.contains(previouslyFocused)) {
        previouslyFocused.focus()
      }
    }
  }, [isOpen, onClose, containerRef, initialFocusRef])
}
