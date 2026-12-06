import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { db } from './db'
import { lookupWord } from './services/dictionary'
import 'fake-indexeddb/auto'

vi.mock('./services/dictionary', () => ({
  lookupWord: vi.fn().mockResolvedValue({
    status: 'found',
    meanings: [],
    pronunciation: undefined,
    pronunciationAudio: undefined,
  }),
}))

vi.mock('./services/spellcheck', () => ({
  getSuggestions: vi.fn().mockResolvedValue(['hello']),
}))

describe('app', () => {
  beforeEach(async () => {
    window.history.replaceState({}, '', '/')
    localStorage.clear()
    localStorage.setItem('words-audio-migrated', 'true')
    vi.clearAllMocks()
    await db.words.clear()
    await db.lists.clear()
    await db.wordLists.clear()
  })

  it.each([false, true])('uses the saved word path for a spelling suggestion (already saved: %s)', async (alreadySaved) => {
    const base = { definitions: [], createdAt: 1, updatedAt: 1 }
    await db.lists.add({ id: 'list-1', name: 'Favorites', createdAt: 1, updatedAt: 1 })
    await db.words.add({ ...base, id: 'typo', text: 'helo', definitionStatus: 'not_found' })
    await db.wordLists.add({ wordId: 'typo', listId: 'list-1' })
    if (alreadySaved)
      await db.words.add({ ...base, id: 'saved', text: 'hello', definitionStatus: 'found' })

    render(<App initialListId="list-1" />)
    fireEvent.click(await screen.findByRole('button', { name: 'hello' }))

    await screen.findByRole('heading', { name: 'hello' })
    const expectedId = alreadySaved ? 'saved' : 'typo'
    expect(await db.words.where('text').equals('hello').primaryKeys()).toEqual([expectedId])
    expect(await db.wordLists.get([expectedId, 'list-1'])).toBeDefined()
    if (alreadySaved) {
      expect(await screen.findByText('"hello" is already in your collection')).toBeVisible()
      expect(await db.words.get('typo')).toMatchObject({ text: 'helo' })
      expect(lookupWord).not.toHaveBeenCalled()
    }
    else {
      expect(lookupWord).toHaveBeenCalledExactlyOnceWith('hello')
    }
  })

  it('renders the word input after loading', async () => {
    render(<App />)
    await waitFor(() => {
      expect(screen.getByPlaceholderText('Words I like')).toBeInTheDocument()
    })
  })

  it('shows intro card when no words exist', async () => {
    render(<App />)
    await waitFor(() => {
      expect(screen.getByText('Start by typing a word you like')).toBeInTheDocument()
    })
    expect(screen.getByText(/Enter words above/)).toBeInTheDocument()
  })

  it('does not show auth tooltip immediately when not signed in', async () => {
    render(<App />)
    await waitFor(() => {
      expect(screen.getByPlaceholderText('Words I like')).toBeInTheDocument()
    })
    expect(screen.queryByLabelText('Sign in to sync')).not.toBeInTheDocument()
  })

  it('shows avatar popover after first added word when not signed in', async () => {
    render(<App />)
    await waitFor(() => {
      expect(screen.getByLabelText('Enter a word')).toBeInTheDocument()
    })

    // Intro card should be visible before adding word
    expect(screen.getByText('Start by typing a word you like')).toBeInTheDocument()

    const input = screen.getByLabelText('Enter a word')
    fireEvent.change(input, { target: { value: 'ephemeral' } })
    fireEvent.submit(input.closest('form')!)

    await waitFor(() => {
      expect(screen.getByText(/only saved on this device/i)).toBeInTheDocument()
    })

    // Intro card should disappear after adding a word
    expect(screen.queryByText('Start by typing a word you like')).not.toBeInTheDocument()
  })

  it.each([false, true])('adds a typed word to the current list (already saved: %s)', async (alreadySaved) => {
    const now = Date.now()
    await db.lists.add({
      id: 'list-1',
      name: 'Favorites',
      createdAt: now,
      updatedAt: now,
    })
    if (alreadySaved) {
      await db.words.add({
        id: 'saved',
        text: 'ephemeral',
        definitions: [],
        definitionStatus: 'found',
        createdAt: now,
        updatedAt: now,
      })
    }
    window.history.replaceState({}, '', '/lists/list-1')

    render(<App initialListId="list-1" />)
    await waitFor(() => {
      expect(screen.getByText('Favorites')).toBeInTheDocument()
    })

    const input = screen.getByLabelText('Enter a word')
    fireEvent.change(input, { target: { value: ' Ephemeral ' } })
    fireEvent.submit(input.closest('form')!)

    await waitFor(async () => {
      const assignments = await db.wordLists.where('listId').equals('list-1').count()
      expect(assignments).toBe(1)
    })
    const saved = await db.words.toArray()
    expect(saved).toEqual([expect.objectContaining({ text: 'ephemeral' })])
    if (alreadySaved) {
      expect(saved[0].id).toBe('saved')
      expect(lookupWord).not.toHaveBeenCalled()
      expect(await screen.findByText('"ephemeral" is already in your collection')).toBeVisible()
    }
  })

  it('shows login tooltip again after 10 words when signed out', async () => {
    const now = Date.now()
    await db.words.bulkAdd(
      Array.from({ length: 10 }, (_, i) => ({
        id: `seed-${i}`,
        text: `seed-word-${i}`,
        definitions: [],
        definitionStatus: 'found' as const,
        createdAt: now + i,
        updatedAt: now + i,
      })),
    )

    render(<App />)

    await waitFor(() => {
      expect(screen.getByLabelText('Sign in to sync')).toBeInTheDocument()
    })
  })

  it.each(['restore', 'expire'] as const)('keeps delete Undo available until 8 seconds (%s)', async (outcome) => {
    const now = Date.now()
    await db.words.add({
      id: 'word-1',
      text: 'ephemeral',
      definitions: [],
      definitionStatus: 'found',
      createdAt: now,
      updatedAt: now,
    })
    vi.stubGlobal('matchMedia', (media: string) => ({
      matches: media === '(hover: hover) and (pointer: fine)',
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }))

    try {
      render(<App />)
      const deleteButton = await screen.findByRole('button', { name: 'Delete word' })
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      await act(async () => {
        fireEvent.click(deleteButton)
        expect(await db.transaction('r', db.words, () => db.words.get('word-1'))).toBeUndefined()
      })
      const undo = screen.getByRole('button', { name: 'Undo' })

      act(() => vi.advanceTimersByTime(7999))
      expect(undo).toBeVisible()
      expect(undo).toBeEnabled()

      if (outcome === 'restore') {
        fireEvent.click(undo)
        vi.useRealTimers()
        await waitFor(() => expect(undo).not.toBeInTheDocument())
        const restored = await db.words.get('word-1')
        expect(restored).toMatchObject({ text: 'ephemeral' })
        expect(restored?.updatedAt).toBeGreaterThan(now)
      }
      else {
        act(() => vi.advanceTimersByTime(1))
        expect(undo).not.toBeInTheDocument()
      }
    }
    finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it.each([false, true])('saves a looked-up word into the current list (already in collection: %s)', async (isDuplicate) => {
    const now = Date.now()
    const originalDefinitions = [{
      partOfSpeech: 'adjective',
      definitions: [{ definition: 'Of or relating to an elegy.', synonyms: [], antonyms: [] }],
      synonyms: [],
      antonyms: [],
    }]
    const lookupMeanings = [{
      partOfSpeech: 'noun',
      definitions: [{ definition: 'A poem of lamentation.', synonyms: [], antonyms: [] }],
      synonyms: [],
      antonyms: [],
    }]
    const savedMeanings = [{
      ...lookupMeanings[0],
      definitions: [{ definition: 'An existing definition.', synonyms: [], antonyms: [] }],
    }]
    vi.mocked(lookupWord).mockResolvedValueOnce({ status: 'found', meanings: lookupMeanings })
    await db.lists.add({ id: 'list-1', name: 'Favorites', createdAt: now, updatedAt: now })
    await db.words.add({ id: 'original', text: 'elegiac', definitions: originalDefinitions, definitionStatus: 'found', createdAt: now, updatedAt: now })
    await db.wordLists.add({ wordId: 'original', listId: 'list-1' })
    if (isDuplicate) {
      await db.words.add({ id: 'existing', text: 'elegy', definitions: savedMeanings, definitionStatus: 'found', createdAt: now, updatedAt: now })
    }
    window.history.replaceState({}, '', '/lists/list-1')

    render(<App initialListId="list-1" />)
    await screen.findByText('Favorites')
    fireEvent.click(await screen.findByRole('heading', { name: 'elegiac' }))
    expect(screen.queryByRole('button', { name: 'Add elegy' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Look up elegy' }))
    const addButton = await screen.findByRole('button', { name: 'Add elegy' })
    expect(await db.words.count()).toBe(isDuplicate ? 2 : 1)
    fireEvent.click(addButton)

    await screen.findByRole('heading', { name: 'elegy' })
    expect(await screen.findByText(isDuplicate ? 'elegy is already in your collection.' : 'Added elegy to your collection.')).toBeInTheDocument()
    expect(vi.mocked(lookupWord).mock.calls).toEqual([['elegy']])
    const savedWords = await db.words.where('text').equals('elegy').toArray()
    expect(savedWords).toHaveLength(1)
    const [savedWord] = savedWords
    expect(savedWord.definitions).toEqual(isDuplicate ? savedMeanings : lookupMeanings)
    expect(await db.wordLists.where('listId').equals('list-1').toArray()).toEqual(expect.arrayContaining([
      expect.objectContaining({ wordId: 'original' }),
      expect.objectContaining({ wordId: savedWord.id }),
    ]))
    expect((await db.words.get('original'))?.definitions).toEqual(originalDefinitions)
  })
})
