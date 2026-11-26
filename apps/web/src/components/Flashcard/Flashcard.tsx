import type { DictionaryMeaning } from '@words/shared'
import { motion, useReducedMotion } from 'framer-motion'
import { useCallback, useEffect, useRef } from 'react'
import styles from './Flashcard.module.css'

interface FlashcardProps {
  text: string
  meanings: DictionaryMeaning[]
  pronunciation?: string
  flipped: boolean
  onFlip: () => void
  onSwipeMove?: (offset: number) => void
  onSwipeEnd?: (direction: -1 | 0 | 1) => void
}

const SWIPE_THRESHOLD = 70
const SWIPE_VELOCITY = 350
const DIRECTION_LOCK_THRESHOLD = 8

interface GestureState {
  startX: number
  startY: number
  startTime: number
  mode: 'pending' | 'horizontal' | 'vertical'
}

function FlipIcon() {
  return (
    <svg className={styles.flipHint} aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13 6a5.25 5.25 0 0 0-9-2L2 6m0-3v3h3m-2 4a5.25 5.25 0 0 0 9 2l2-2m0 3v-3h-3" />
    </svg>
  )
}

export function Flashcard({ text, meanings, pronunciation, flipped, onFlip, onSwipeMove, onSwipeEnd }: FlashcardProps) {
  const prefersReducedMotion = useReducedMotion()
  const wasDragging = useRef(false)
  const gesture = useRef<GestureState | null>(null)
  const dragLayerRef = useRef<HTMLDivElement>(null)

  const resetClickGuard = () => {
    requestAnimationFrame(() => {
      wasDragging.current = false
    })
  }

  const handleClick = useCallback(() => {
    if (wasDragging.current)
      return
    onFlip()
  }, [onFlip])

  const finishGesture = useCallback((clientX: number) => {
    const current = gesture.current
    gesture.current = null
    if (!current || current.mode !== 'horizontal')
      return

    const dx = clientX - current.startX
    const elapsedSeconds = Math.max((performance.now() - current.startTime) / 1000, 0.001)
    const velocity = dx / elapsedSeconds
    resetClickGuard()
    const committed = Math.abs(dx) >= SWIPE_THRESHOLD
      || (Math.abs(dx) >= 20 && Math.abs(velocity) >= SWIPE_VELOCITY)
    onSwipeEnd?.(committed ? (dx < 0 ? 1 : -1) : 0)
  }, [onSwipeEnd])

  const cancelGesture = useCallback(() => {
    if (gesture.current?.mode === 'horizontal')
      onSwipeEnd?.(0)
    gesture.current = null
    resetClickGuard()
  }, [onSwipeEnd])

  const updateGesture = useCallback((clientX: number, clientY: number, preventDefault: () => void) => {
    const current = gesture.current
    if (!current)
      return

    const dx = clientX - current.startX
    const dy = clientY - current.startY
    const absX = Math.abs(dx)
    const absY = Math.abs(dy)

    if (current.mode === 'pending' && Math.max(absX, absY) > DIRECTION_LOCK_THRESHOLD)
      current.mode = absX > absY * 1.2 ? 'horizontal' : 'vertical'

    if (current.mode !== 'horizontal')
      return

    preventDefault()
    wasDragging.current = true
    onSwipeMove?.(dx)
  }, [onSwipeMove])

  const startGesture = useCallback((clientX: number, clientY: number) => {
    if (!onSwipeMove || prefersReducedMotion)
      return
    gesture.current = {
      startX: clientX,
      startY: clientY,
      startTime: performance.now(),
      mode: 'pending',
    }
  }, [onSwipeMove, prefersReducedMotion])

  useEffect(() => {
    const node = dragLayerRef.current
    if (!node)
      return

    const handleTouchStart = (e: TouchEvent) => {
      const touch = e.touches[0]
      if (touch)
        startGesture(touch.clientX, touch.clientY)
    }
    const handleTouchMove = (e: TouchEvent) => {
      const touch = e.touches[0]
      if (touch)
        updateGesture(touch.clientX, touch.clientY, () => e.cancelable && e.preventDefault())
    }
    const handleTouchEnd = (e: TouchEvent) => {
      const touch = e.changedTouches[0]
      if (touch)
        finishGesture(touch.clientX)
    }
    node.addEventListener('touchstart', handleTouchStart, { capture: true, passive: true })
    node.addEventListener('touchmove', handleTouchMove, { capture: true, passive: false })
    node.addEventListener('touchend', handleTouchEnd, { capture: true, passive: true })
    node.addEventListener('touchcancel', cancelGesture, { capture: true, passive: true })
    return () => {
      node.removeEventListener('touchstart', handleTouchStart, { capture: true })
      node.removeEventListener('touchmove', handleTouchMove, { capture: true })
      node.removeEventListener('touchend', handleTouchEnd, { capture: true })
      node.removeEventListener('touchcancel', cancelGesture, { capture: true })
    }
  }, [cancelGesture, finishGesture, startGesture, updateGesture])

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        onFlip()
      }
    },
    [onFlip],
  )

  return (
    <div className={styles.scene}>
      <motion.div
        ref={dragLayerRef}
        className={styles.dragLayer}
        onPointerDownCapture={(e) => {
          if (e.pointerType !== 'touch' && e.button === 0) {
            startGesture(e.clientX, e.clientY)
            if (gesture.current)
              e.currentTarget.setPointerCapture(e.pointerId)
          }
        }}
        onPointerMoveCapture={(e) => {
          if (e.pointerType !== 'touch')
            updateGesture(e.clientX, e.clientY, () => e.preventDefault())
        }}
        onPointerUpCapture={(e) => {
          if (e.pointerType !== 'touch')
            finishGesture(e.clientX)
        }}
        onPointerCancelCapture={(e) => {
          if (e.pointerType !== 'touch')
            cancelGesture()
        }}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        role="button"
        tabIndex={0}
        aria-pressed={flipped}
        aria-label={flipped ? `Definition of ${text}` : `Tap to reveal definition of ${text}`}
      >
        <motion.div
          className={styles.card}
          initial={false}
          animate={{ rotateY: flipped ? 180 : 0 }}
          transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.48, ease: 'easeInOut' }}
        >
          <div className={`${styles.face} ${styles.front}`} aria-hidden={flipped}>
            <h2 className={styles.word}>{text.toLowerCase()}</h2>
            {pronunciation && <span className={styles.pronunciation}>{pronunciation}</span>}
            <FlipIcon />
          </div>
          <div className={`${styles.face} ${styles.back}`} aria-hidden={!flipped} inert={!flipped}>
            <div className={styles.backScroll}>
              {meanings.map((meaning, i) => (
                <div key={`${meaning.partOfSpeech}-${i}`} className={styles.meaning}>
                  <span className={styles.pos}>{meaning.partOfSpeech}</span>
                  <ol className={styles.definitions}>
                    {meaning.definitions.map((def, j) => (
                      <li key={j} className={styles.definition}>
                        {def.definition}
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
            <FlipIcon />
          </div>
        </motion.div>
      </motion.div>
    </div>
  )
}
