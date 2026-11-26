import type { Word } from '@words/shared'
import { animate, AnimatePresence, motion, useMotionValue, useReducedMotion } from 'framer-motion'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Flashcard } from '../components/Flashcard'
import { ListSelector } from '../components/ListSelector'
import { listStore, wordStore } from '../db'
import { useFlashcardDeck } from '../hooks/useFlashcardDeck'
import { useLists } from '../hooks/useLists'
import styles from './Flashcards.module.css'

interface FlashcardsProps {
  initialListId?: string | null
}

export function Flashcards({ initialListId = null }: FlashcardsProps) {
  const [words, setWords] = useState<Word[]>([])
  const [loading, setLoading] = useState(true)
  const [listFilterId, setListFilterId] = useState<string | null>(initialListId)
  const [listWordIds, setListWordIds] = useState<Set<string> | null>(null)
  const [showListSelector, setShowListSelector] = useState(false)
  const [reshuffleKey, setReshuffleKey] = useState(0)
  const [flippedId, setFlippedId] = useState<string | null>(null)
  const [missedIds, setMissedIds] = useState<Set<string>>(() => new Set())
  const [replayIds, setReplayIds] = useState<Set<string> | null>(null)
  const { lists } = useLists()
  const prefersReducedMotion = useReducedMotion()
  const swipeX = useMotionValue(0)
  const trackRef = useRef<HTMLDivElement>(null)
  const settlingRef = useRef(false)

  useEffect(() => {
    wordStore.getAll().then((stored) => {
      setWords(stored)
      setLoading(false)
    }).catch(() => setLoading(false))
  }, [])

  useEffect(() => {
    if (!listFilterId) {
      setListWordIds(null)
      return
    }
    listStore.getWordIdsForList(listFilterId).then(ids => setListWordIds(new Set(ids)))
  }, [listFilterId])

  const { deck, current, index, total, isComplete, hasPrev, next, prev, restart } = useFlashcardDeck(words, replayIds ?? listWordIds, reshuffleKey)
  const activeListName = useMemo(() => lists.find(l => l.id === listFilterId)?.name ?? 'All Words', [lists, listFilterId])
  const flipped = current !== null && flippedId === current.id

  const resetSwipe = useCallback(() => {
    swipeX.jump(0)
    settlingRef.current = false
  }, [swipeX])
  useEffect(() => resetSwipe, [resetSwipe])

  const handleNext = useCallback(() => {
    resetSwipe()
    setFlippedId(null)
    next()
  }, [next, resetSwipe])
  const handlePrev = useCallback(() => {
    resetSwipe()
    setFlippedId(null)
    prev()
  }, [prev, resetSwipe])
  const handleRestart = useCallback(() => {
    resetSwipe()
    setFlippedId(null)
    restart()
  }, [resetSwipe, restart])
  const handleReshuffle = useCallback(() => {
    setMissedIds(new Set())
    setReplayIds(null)
    handleRestart()
    setReshuffleKey(k => k + 1)
  }, [handleRestart])

  const handleSwipeMove = useCallback((offset: number) => {
    if (settlingRef.current)
      return
    swipeX.stop()
    const width = trackRef.current?.offsetWidth ?? 0
    const constrained = offset > 0 && !hasPrev ? offset * 0.2 : offset
    swipeX.set(Math.max(-width, Math.min(width, constrained)))
  }, [hasPrev, swipeX])

  const handleSwipeEnd = useCallback((step: -1 | 0 | 1) => {
    if (settlingRef.current)
      return
    if (step === 0 || (step === -1 && !hasPrev)) {
      animate(swipeX, 0, { duration: 0.2, ease: 'easeOut' })
      return
    }
    const track = trackRef.current
    if (!track)
      return
    const neighbor = track.querySelector<HTMLElement>(`[data-card-offset="${step}"]`)
    const target = neighbor ? -neighbor.offsetLeft : -track.offsetWidth
    settlingRef.current = true
    animate(swipeX, target, {
      duration: 0.22,
      ease: 'easeOut',
      onComplete: step === 1 ? handleNext : handlePrev,
    })
  }, [handleNext, handlePrev, hasPrev, swipeX])

  const handleRate = (again: boolean) => {
    if (!current || !flipped)
      return
    const id = current.id
    setMissedIds((previous) => {
      const updated = new Set(previous)
      if (again)
        updated.add(id)
      else
        updated.delete(id)
      return updated
    })
    handleNext()
  }

  const handleReplay = () => {
    setReplayIds(missedIds)
    handleRestart()
  }

  const handleSelectList = useCallback((id: string | null) => {
    setListFilterId(id)
    setShowListSelector(false)
    handleReshuffle()
  }, [handleReshuffle])

  const visibleCards = prefersReducedMotion
    ? [{ word: current, offset: 0 }]
    : [
        { word: deck[index - 1], offset: -1 },
        { word: current, offset: 0 },
        { word: deck[index + 1], offset: 1 },
      ]

  return (
    <div className={styles.page} data-testid="flashcards-page">
      <div className={styles.container}>
        <header className={styles.header}>
          <a className={styles.homeLink} href="/">← Words I Like</a>
          <button className={styles.listSwitch} type="button" onClick={() => setShowListSelector(true)}>
            {activeListName}
          </button>
        </header>

        <AnimatePresence mode="wait">
          {loading
            ? (
                <motion.div key="loading" className={styles.center} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  Loading…
                </motion.div>
              )
            : total === 0
              ? (
                  <motion.div key="empty" className={styles.center} initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                    No words with definitions to study yet.
                  </motion.div>
                )
              : isComplete
                ? (
                    <motion.div key="done" className={styles.center} initial={{ opacity: 0, scale: prefersReducedMotion ? 1 : 0.92 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.35, ease: [0.34, 1.56, 0.64, 1] }}>
                      <h2 className={styles.doneTitle}>All done!</h2>
                      <p className={styles.doneText}>
                        You reviewed
                        {' '}
                        {total}
                        {' '}
                        {total === 1 ? 'word' : 'words'}
                        .
                      </p>
                      <div className={styles.actions}>
                        {missedIds.size > 0 && (
                          <button className={styles.primaryButton} type="button" onClick={handleReplay}>
                            {`Review missed cards (${missedIds.size})`}
                          </button>
                        )}
                        <button className={missedIds.size > 0 ? styles.secondaryButton : styles.primaryButton} type="button" onClick={handleReshuffle}>
                          Reshuffle &amp; restart
                        </button>
                      </div>
                    </motion.div>
                  )
                : (
                    <div className={styles.deck} key="deck">
                      <div className={styles.progress}>
                        {index + 1}
                        {' '}
                        /
                        {' '}
                        {total}
                      </div>
                      <div className={styles.progressTrack}>
                        <motion.div className={styles.progressBar} animate={{ width: `${((index + 1) / total) * 100}%` }} transition={{ duration: prefersReducedMotion ? 0 : 0.3 }} />
                      </div>
                      <div className={styles.stage}>
                        <motion.div ref={trackRef} className={`${styles.cardTrack} ${prefersReducedMotion ? styles.cardTrackReduced : ''}`} style={{ x: swipeX }}>
                          {visibleCards.map(({ word, offset }) => word && (
                            <div
                              key={word.id}
                              data-card-offset={offset}
                              className={`${styles.cardWrap} ${offset === -1 ? styles.previousCard : offset === 1 ? styles.nextCard : ''}`}
                              inert={offset !== 0}
                              aria-hidden={offset !== 0}
                            >
                              <Flashcard
                                text={word.text}
                                meanings={word.definitions}
                                pronunciation={word.pronunciation}
                                flipped={offset === 0 && flipped}
                                onFlip={() => {
                                  if (!settlingRef.current)
                                    setFlippedId(id => id === word.id ? null : word.id)
                                }}
                                onSwipeMove={offset === 0 ? handleSwipeMove : undefined}
                                onSwipeEnd={offset === 0 ? handleSwipeEnd : undefined}
                              />
                            </div>
                          ))}
                        </motion.div>
                      </div>
                      {flipped && (
                        <div className={`${styles.actions} ${styles.rating}`} role="group" aria-label="Rate your recall">
                          <button className={styles.secondaryButton} type="button" onClick={() => handleRate(true)}>Review again</button>
                          <button className={styles.secondaryButton} type="button" onClick={() => handleRate(false)}>I knew it</button>
                        </div>
                      )}
                      <div className={styles.controls}>
                        <button className={styles.navButton} type="button" onClick={handlePrev} disabled={!hasPrev} aria-label="Previous card">
                          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M20 12H4m6-6-6 6 6 6" />
                          </svg>
                        </button>
                        <button className={styles.restartButton} type="button" onClick={handleRestart}>Restart</button>
                        <button className={styles.navButton} type="button" onClick={handleNext} aria-label="Next card">
                          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M4 12h16m-6-6 6 6-6 6" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  )}
        </AnimatePresence>
      </div>

      {showListSelector && (
        <ListSelector
          isOpen={showListSelector}
          onClose={() => setShowListSelector(false)}
          lists={lists}
          activeListId={listFilterId}
          onSelect={handleSelectList}
        />
      )}
    </div>
  )
}
