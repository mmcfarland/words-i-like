import type { Word } from '@words/shared'
import type { LookupResult } from '../services/dictionary'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { wordStore } from '../db'
import { listStore } from '../db/listStore'
import { analytics } from '../services/analytics'
import { lookupWord } from '../services/dictionary'
import { queueDeletedWord } from '../services/sync'

let nextId = 0
function generateId(): string {
  return `word-${Date.now()}-${nextId++}`
}

function normalizeText(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036F]/g, '').toLowerCase()
}

function wordMatchesSearch(word: Word, query: string): boolean {
  const normalizedQuery = normalizeText(query)
  if (normalizeText(word.text).includes(normalizedQuery))
    return true
  for (const meaning of word.definitions) {
    for (const def of meaning.definitions) {
      if (normalizeText(def.definition).includes(normalizedQuery))
        return true
      if (def.example && normalizeText(def.example).includes(normalizedQuery))
        return true
    }
  }
  return false
}

export interface WordCollectionResult {
  words: Word[]
  filteredWords: Word[]
  addWord: (text: string, lookup?: LookupResult, correctionId?: string) => Promise<{ isDuplicate: boolean, wordId: string } | undefined>
  deleteWord: (id: string) => Promise<{ deletedAt: number, hadDuplicate: boolean }>
  restoreWord: (word: Word, deletion: { deletedAt: number, hadDuplicate: boolean }) => Promise<void>
  toggleExpanded: (id: string) => void
  expandedIds: Set<string>
  isLoading: boolean
  refreshWords: () => Promise<void>
  localChangeVersion: number
  filterByListId: string | null
  setFilterByListId: (id: string | null) => void
  searchQuery: string
  setSearchQuery: (query: string) => void
}

export function useWordCollection(): WordCollectionResult {
  const [words, setWords] = useState<Word[]>([])
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  const [isLoading, setIsLoading] = useState(true)
  const [filterByListId, setFilterByListId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [listWordIds, setListWordIds] = useState<Set<string> | null>(null)
  const [localChangeVersion, setLocalChangeVersion] = useState(0)

  // Load words from IndexedDB on mount
  useEffect(() => {
    let active = true
    wordStore.getAll().then((stored) => {
      if (!active)
        return
      setWords(stored)
      setIsLoading(false)
    }).catch(() => {
      if (active)
        setIsLoading(false)
    })
    return () => {
      active = false
    }
  }, [])

  // Load word IDs for selected list
  useEffect(() => {
    if (!filterByListId) {
      setListWordIds(null)
      return
    }
    listStore.getWordIdsForList(filterByListId).then((ids) => {
      setListWordIds(new Set(ids))
    })
  }, [filterByListId])

  const filteredWords = useMemo(() => {
    let result = words
    if (listWordIds !== null) {
      result = result.filter(w => listWordIds.has(w.id))
    }
    if (searchQuery.trim()) {
      result = result.filter(w => wordMatchesSearch(w, searchQuery.trim()))
    }
    return result
  }, [words, listWordIds, searchQuery])

  const markLocalChange = useCallback(() => {
    setLocalChangeVersion(prev => prev + 1)
  }, [])

  const addWord = useCallback(async (text: string, lookup?: LookupResult, correctionId?: string) => {
    const normalized = text.trim().toLowerCase()
    if (!normalized)
      return

    const now = Date.now()
    const saved = await wordStore.add({
      id: correctionId ?? generateId(),
      text: normalized,
      definitions: lookup?.meanings ?? [],
      definitionStatus: lookup?.status ?? 'pending',
      pronunciation: lookup?.pronunciation,
      pronunciationAudio: lookup?.pronunciationAudio,
      sourceUrl: lookup?.sourceUrl,
      examples: lookup?.examples,
      createdAt: now,
      updatedAt: now,
    }, { correction: correctionId ? { id: correctionId, onLastRemoved: queueDeletedWord } : undefined })
    if (!saved)
      return
    const { word: newWord, isDuplicate } = saved
    if (isDuplicate) {
      setExpandedIds(prev => new Set(prev).add(newWord.id))
      return { isDuplicate, wordId: newWord.id }
    }

    setWords(prev => correctionId
      ? prev.map(word => word.id === newWord.id ? newWord : word)
      : [newWord, ...prev])
    markLocalChange()

    const result = lookup ?? await lookupWord(normalized)
    if (!correctionId && result.status === 'found')
      analytics.definitionFound('primary')
    else if (!correctionId && result.status === 'not_found')
      analytics.definitionNotFound()
    if (lookup)
      return { isDuplicate: false, wordId: newWord.id }
    const updates = {
      definitions: result.meanings,
      pronunciation: result.pronunciation,
      pronunciationAudio: result.pronunciationAudio,
      definitionStatus: result.status,
      sourceUrl: result.sourceUrl,
      updatedAt: Math.max(Date.now(), newWord.updatedAt),
      ...(result.examples?.length ? { examples: result.examples } : {}),
    }

    // Update IndexedDB
    await wordStore.update(newWord.id, updates)
    setWords(prev =>
      prev.map(w =>
        w.id === newWord.id
          ? { ...w, ...updates }
          : w,
      ),
    )
    markLocalChange()

    return { isDuplicate: false, wordId: newWord.id }
  }, [markLocalChange])

  const toggleExpanded = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      }
      else {
        next.add(id)
      }
      return next
    })
  }, [])

  const deleteWord = useCallback(async (id: string) => {
    const deletion = await wordStore.delete(id, queueDeletedWord)
    analytics.wordDeleted()
    setWords(prev => prev.filter(w => w.id !== id))
    setExpandedIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
    markLocalChange()
    return deletion
  }, [markLocalChange])

  const restoreWord = useCallback(async (word: Word, { deletedAt, hadDuplicate }: { deletedAt: number, hadDuplicate: boolean }) => {
    const restored = { ...word, updatedAt: Math.max(Date.now(), deletedAt + 1) }
    await wordStore.add(restored, { restoreLegacyDuplicate: hadDuplicate })
    markLocalChange()
  }, [markLocalChange])

  const refreshWords = useCallback(async () => {
    const stored = await wordStore.getAll()
    setWords(stored)
    // Also refresh list filter if active
    if (filterByListId) {
      const ids = await listStore.getWordIdsForList(filterByListId)
      setListWordIds(new Set(ids))
    }
  }, [filterByListId])

  return {
    words,
    filteredWords,
    addWord,
    deleteWord,
    restoreWord,
    toggleExpanded,
    expandedIds,
    isLoading,
    refreshWords,
    localChangeVersion,
    filterByListId,
    setFilterByListId,
    searchQuery,
    setSearchQuery,
  }
}
