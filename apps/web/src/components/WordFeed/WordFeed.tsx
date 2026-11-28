import type { DictionaryMeaning, Word } from '@words/shared'
import type { PanInfo } from 'framer-motion'
import type { MouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import type { WordCardProps } from '../WordCard/WordCard'
import { animate, AnimatePresence, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion'
import { useEffect, useRef } from 'react'
import { WordCard } from '../WordCard'
import styles from './WordFeed.module.css'

interface WordFeedProps {
  words: Word[]
  wordListNames?: Record<string, string[]>
  showSwipeHint?: boolean
  expandedIds: Set<string>
  onToggle: (id: string) => void
  onDelete?: (wordId: string) => void
  onCorrectWord?: (wordId: string, correctedText: string) => void
  onAssignToList?: (wordId: string) => void
  onExamplesGenerated?: (wordId: string, examples: string[]) => void
  onShareWord?: WordCardProps['onShareWord']
  onAddWord?: (text: string, definitions: DictionaryMeaning[], pronunciation?: string, pronunciationAudio?: string) => void
  onSaveLookup?: WordCardProps['onSaveLookup']
  mode?: 'default' | 'shared'
}

function supportsFinePointer() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(hover: hover) and (pointer: fine)').matches
}

// Deleting is destructive, so require a clearly deliberate gesture: either pull
// the card a long way across, or a fast, decisive flick that still travels well.
const DELETE_DRAG_DISTANCE = -168
const DELETE_FLICK_DISTANCE = -112
const DELETE_FLICK_VELOCITY = -1500
const SWIPE_SLOP = 14
const CARD_CONTROL = 'button, a, input, select, textarea, [contenteditable="true"]'

function SwipeableCard({ children, onDelete, showSwipeHint, swipeEnabled }: { children: React.ReactNode, onDelete?: () => void, showSwipeHint?: boolean, swipeEnabled: boolean }) {
  const x = useMotionValue(0)
  const deleteOpacity = useTransform(x, [DELETE_DRAG_DISTANCE, -80], [1, 0])
  const deleteScale = useTransform(x, [DELETE_DRAG_DISTANCE, -80], [1, 0.8])
  const prefersReducedMotion = useReducedMotion()
  const intentRef = useRef<'pending' | 'swipe' | 'ignore'>('ignore')

  function handlePointerDown(event: ReactPointerEvent) {
    if (!event.isPrimary)
      return
    intentRef.current = event.target instanceof Element && event.target.closest(CARD_CONTROL) ? 'ignore' : 'pending'
  }

  function handlePan(_: PointerEvent, { offset }: PanInfo) {
    if (intentRef.current === 'pending') {
      if (offset.x < -SWIPE_SLOP && -offset.x > Math.abs(offset.y) * 1.5) {
        intentRef.current = 'swipe'
        x.stop()
      }
      else if (Math.abs(offset.y) >= SWIPE_SLOP || offset.x >= SWIPE_SLOP) {
        intentRef.current = 'ignore'
      }
    }
    if (intentRef.current === 'swipe') {
      const distance = Math.min(0, offset.x + SWIPE_SLOP)
      x.set(distance < -210 ? -210 + (distance + 210) * 0.1 : distance)
    }
  }

  function handlePanEnd(event: PointerEvent, { offset, velocity }: PanInfo) {
    if (intentRef.current !== 'swipe')
      return
    const draggedFarEnough = offset.x < DELETE_DRAG_DISTANCE
    const decisiveFlick = offset.x < DELETE_FLICK_DISTANCE && velocity.x < DELETE_FLICK_VELOCITY
    if (event.type !== 'pointercancel' && (draggedFarEnough || decisiveFlick))
      onDelete?.()
    else
      animate(x, 0, { duration: prefersReducedMotion ? 0 : 0.2 })
  }

  function handleClickCapture(event: MouseEvent) {
    if (event.detail > 0 && intentRef.current === 'swipe') {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  useEffect(() => {
    if (!swipeEnabled || !showSwipeHint || prefersReducedMotion || import.meta.env.MODE === 'test')
      return
    const controls = animate(x, [0, -84, 0, -48, 0], {
      duration: 1.2,
      times: [0, 0.28, 0.52, 0.74, 1],
      ease: 'easeInOut',
    })
    return () => controls.stop()
  }, [swipeEnabled, showSwipeHint, prefersReducedMotion, x])

  return (
    <div className={styles.swipeContainer}>
      {onDelete && (
        <motion.div
          className={styles.deleteIndicator}
          style={{ opacity: deleteOpacity, scale: deleteScale }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          </svg>
          Delete
        </motion.div>
      )}
      <motion.div
        style={{ x }}
        onPointerDownCapture={swipeEnabled ? handlePointerDown : undefined}
        onPan={swipeEnabled ? handlePan : undefined}
        onPanEnd={swipeEnabled ? handlePanEnd : undefined}
        onClickCapture={swipeEnabled ? handleClickCapture : undefined}
        className={styles.swipeContent}
      >
        {children}
        {swipeEnabled && (
          <div className={styles.swipeHandle} data-swipe-handle="true" aria-hidden="true" />
        )}
      </motion.div>
    </div>
  )
}

export function WordFeed({ words, wordListNames, showSwipeHint = false, expandedIds: _expandedIds, onToggle: _onToggle, onDelete, onCorrectWord, onAssignToList, onExamplesGenerated, onShareWord, onAddWord, onSaveLookup, mode = 'default' }: WordFeedProps) {
  if (words.length === 0) {
    return null
  }

  const isFinePointer = supportsFinePointer()
  const canDelete = mode !== 'shared' && Boolean(onDelete)
  const swipeEnabled = !isFinePointer && canDelete
  const canManageExamples = mode !== 'shared'

  return (
    <div className={styles.feed}>
      <AnimatePresence initial={false}>
        {words.map((word, index) => (
          <motion.div
            key={word.id}
            data-word-id={word.id}
            layout
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, x: -300, transition: { duration: 0.2 } }}
            transition={{ duration: 0.35, ease: 'easeOut' }}
          >
            <SwipeableCard
              onDelete={canDelete ? () => onDelete?.(word.id) : undefined}
              showSwipeHint={showSwipeHint && index === 0}
              swipeEnabled={swipeEnabled}
            >
              <WordCard
                text={word.text}
                meanings={word.definitions}
                pronunciation={word.pronunciation}
                pronunciationAudio={word.pronunciationAudio}
                definitionStatus={word.definitionStatus}
                wordId={canManageExamples ? word.id : undefined}
                examples={word.examples}
                sourceUrl={word.sourceUrl}
                listNames={wordListNames?.[word.id] ?? []}
                onDelete={canDelete && isFinePointer ? () => onDelete?.(word.id) : undefined}
                onAssignToList={onAssignToList}
                onExamplesGenerated={canManageExamples ? onExamplesGenerated : undefined}
                onCorrectWord={onCorrectWord}
                onShareWord={mode !== 'shared' ? onShareWord : undefined}
                onAddWord={mode === 'shared' ? onAddWord : undefined}
                onSaveLookup={onSaveLookup}
              />
            </SwipeableCard>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
