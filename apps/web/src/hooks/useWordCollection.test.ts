import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../db/schema'
import { authService } from '../services/auth'
import { syncService } from '../services/sync'
import { useWordCollection } from './useWordCollection'
import 'fake-indexeddb/auto'

vi.mock('../services/dictionary', () => ({
  lookupWord: vi.fn().mockResolvedValue({
    status: 'found',
    meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'test def', synonyms: [], antonyms: [] }], synonyms: [], antonyms: [] }],
    pronunciation: '/test/',
  }),
}))

beforeEach(async () => {
  await db.words.clear()
})

afterEach(async () => {
  await db.words.clear()
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe('useWordCollection', () => {
  it('starts with empty words and loading state', () => {
    const { result } = renderHook(() => useWordCollection())
    expect(result.current.isLoading).toBe(true)
  })

  it('loads words from IndexedDB on mount', async () => {
    // Pre-populate IndexedDB
    await db.words.add({
      id: 'existing-1',
      text: 'hello',
      definitions: [],
      definitionStatus: 'found',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })

    const { result } = renderHook(() => useWordCollection())

    // Wait for load
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50))
    })

    expect(result.current.words).toHaveLength(1)
    expect(result.current.words[0].text).toBe('hello')
    expect(result.current.isLoading).toBe(false)
  })

  it('adds a word and persists to IndexedDB', async () => {
    const { result } = renderHook(() => useWordCollection())

    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50))
    })

    await act(async () => {
      const res = await result.current.addWord('test')
      expect(res?.isDuplicate).toBe(false)
    })

    expect(result.current.words).toHaveLength(1)
    expect(result.current.localChangeVersion).toBeGreaterThan(0)

    // Verify persisted
    const stored = await db.words.toArray()
    expect(stored).toHaveLength(1)
    expect(stored[0].text).toBe('test')
  })

  it('does not insert overlapping adds of the same normalized word', async () => {
    const { result } = renderHook(() => useWordCollection())

    await act(async () => {
      const [first, second] = await Promise.all([result.current.addWord(' Hello '), result.current.addWord('hello')])
      expect(first).toMatchObject({ isDuplicate: false })
      expect(second).toEqual({ isDuplicate: true, wordId: first?.wordId })
    })
    expect(await db.words.count()).toBe(1)
  })

  it('leaves the typo and saved word intact when a suggestion is already saved', async () => {
    const { result } = renderHook(() => useWordCollection())
    await act(async () => {
      await result.current.addWord('hello')
      await result.current.addWord('helo', { status: 'not_found', meanings: [] })
    })
    const typo = result.current.words.find(word => word.text === 'helo')!
    await act(async () => {
      await result.current.addWord(' HELLO ', undefined, typo.id)
    })
    expect((await db.words.toArray()).map(word => word.text).sort()).toEqual(['hello', 'helo'])
  })

  it('keeps the other saved row when deleting one legacy duplicate and syncing', async () => {
    const original = { text: 'hello', definitionStatus: 'found' as const, definitions: [], createdAt: 1, updatedAt: 1 }
    await db.words.bulkAdd([{ ...original, id: 'first' }, { ...original, id: 'second' }])
    authService.setAuth('test-token', { id: 'user', displayName: 'User', googleId: 'test-google', avatarUrl: null })
    const { result } = renderHook(() => useWordCollection())
    await act(async () => {
      await result.current.refreshWords()
    })
    const fetchMock = vi.fn(async (_url: string, request: RequestInit) => {
      const { deleted } = JSON.parse(String(request.body))
      return { ok: true, json: async () => ({ words: [], deleted, syncedAt: Date.now() }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    let deletion!: Awaited<ReturnType<typeof result.current.deleteWord>>
    await act(async () => {
      deletion = await result.current.deleteWord('first')
      await syncService.pushAndMerge()
    })
    expect((await db.words.toArray()).map(word => word.id)).toEqual(['second'])

    await act(async () => {
      await result.current.restoreWord({ ...original, id: 'first' }, deletion)
    })
    expect(await db.words.get('first')).toBeDefined()

    await act(async () => {
      await result.current.deleteWord('first')
      await result.current.deleteWord('second')
      await syncService.pushAndMerge()
    })
    const requests = fetchMock.mock.calls.map(([, request]) => JSON.parse(String(request.body)))
    expect(requests[0].deleted).toEqual([])
    expect(requests[1].deleted).toEqual([expect.objectContaining({ text: 'hello' })])
  })

  it('toggles expanded state', async () => {
    const { result } = renderHook(() => useWordCollection())

    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50))
    })

    await act(async () => {
      await result.current.addWord('test')
    })

    const id = result.current.words[0].id

    act(() => {
      result.current.toggleExpanded(id)
    })
    expect(result.current.expandedIds.has(id)).toBe(true)

    act(() => {
      result.current.toggleExpanded(id)
    })
    expect(result.current.expandedIds.has(id)).toBe(false)
  })
})
