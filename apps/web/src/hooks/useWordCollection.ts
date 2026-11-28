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
  addWord: (text: string, lookup?: LookupResult) => Promise<{ isDuplicate: boolean, existingId?: string }>
  deleteWord: (id: string) => Promise<number>
  restoreWord: (word: Word, deletedAt: number) => Promise<void>
  correctWord: (id: string, correctedText: string) => Promise<void>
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

  const addWord = useCallback(async (text: string, lookup?: LookupResult): Promise<{ isDuplicate: boolean, existingId?: string }> => {
    const existing = await wordStore.findByText(text.trim())

    if (existing) {
      setExpandedIds(prev => new Set(prev).add(existing.id))
      return { isDuplicate: true, existingId: existing.id }
    }

    const now = Date.now()
    const newWord: Word = {
      id: generateId(),
      text: text.trim().toLowerCase(),
      definitions: [],
      definitionStatus: 'pending',
      createdAt: now,
      updatedAt: now,
    }

    // Save to IndexedDB immediately
    await wordStore.add(newWord)
    setWords(prev => [newWord, ...prev])
    markLocalChange()

    // Fetch definition
    const result = lookup ?? await lookupWord(text)
    if (result.status === 'found')
      analytics.definitionFound('primary')
    else if (result.status === 'not_found')
      analytics.definitionNotFound()
    const updates = {
      definitions: result.meanings,
      pronunciation: result.pronunciation,
      pronunciationAudio: result.pronunciationAudio,
      definitionStatus: result.status,
      sourceUrl: result.sourceUrl,
      ...(result.examples?.length ? { examples: result.examples } : {}),
    }

    // Update IndexedDB
    await wordStore.update(newWord.id, updates)
    setWords(prev =>
      prev.map(w =>
        w.id === newWord.id
          ? { ...w, ...updates, updatedAt: Date.now() }
          : w,
      ),
    )
    markLocalChange()

    return { isDuplicate: false }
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
    const existing = words.find(word => word.id === id)
    const deletedAt = Math.max(Date.now(), existing?.updatedAt ?? 0)
    if (existing)
      queueDeletedWord(existing.text, deletedAt)
    await wordStore.delete(id)
    analytics.wordDeleted()
    setWords(prev => prev.filter(w => w.id !== id))
    setExpandedIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
    markLocalChange()
    return deletedAt
  }, [words, markLocalChange])

  const restoreWord = useCallback(async (word: Word, deletedAt: number) => {
    const restored = { ...word, updatedAt: Math.max(Date.now(), deletedAt + 1) }
    await wordStore.add(restored)
    markLocalChange()
  }, [markLocalChange])

  const correctWord = useCallback(async (id: string, correctedText: string) => {
    analytics.wordCorrected()
    // Update the word text and re-lookup definition
    await wordStore.update(id, { text: correctedText, definitionStatus: 'pending', definitions: [] })
    setWords(prev =>
      prev.map(w =>
        w.id === id
          ? { ...w, text: correctedText, definitionStatus: 'pending' as const, definitions: [] }
          : w,
      ),
    )
    markLocalChange()

    const result = await lookupWord(correctedText)
    const updates = {
      definitions: result.meanings,
      pronunciation: result.pronunciation,
      pronunciationAudio: result.pronunciationAudio,
      definitionStatus: result.status,
      sourceUrl: result.sourceUrl,
      ...(result.examples?.length ? { examples: result.examples } : {}),
    }
    await wordStore.update(id, updates)
    setWords(prev =>
      prev.map(w =>
        w.id === id
          ? { ...w, ...updates, updatedAt: Date.now() }
          : w,
      ),
    )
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
    correctWord,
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
