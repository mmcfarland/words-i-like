import type { SyncDeletedWord, SyncResponse, SyncWord, Word } from '@words/shared'
import { wordStore } from '../db'
import { authService } from './auth'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001'
const LAST_SYNC_KEY = 'words-last-synced-at'
const PENDING_DELETED_KEY = 'words-pending-deleted'

function getStorageScope(userId = authService.getUser()?.id): string {
  return userId ? `user:${encodeURIComponent(userId)}` : 'anon'
}

function getLastSyncKey(userId = authService.getUser()?.id): string {
  return `${LAST_SYNC_KEY}:${getStorageScope(userId)}`
}

function getPendingDeletedKey(userId = authService.getUser()?.id): string {
  return `${PENDING_DELETED_KEY}:${getStorageScope(userId)}`
}

function readPendingDeleted(userId = authService.getUser()?.id): SyncDeletedWord[] {
  const stored = localStorage.getItem(getPendingDeletedKey(userId))
  if (!stored)
    return []
  try {
    const parsed = JSON.parse(stored)
    if (!Array.isArray(parsed))
      return []
    return parsed.filter(item =>
      item
      && typeof item.text === 'string'
      && item.text.length > 0
      && typeof item.deletedAt === 'number',
    )
  }
  catch {
    return []
  }
}

function writePendingDeleted(words: SyncDeletedWord[], userId = authService.getUser()?.id): void {
  if (words.length === 0) {
    localStorage.removeItem(getPendingDeletedKey(userId))
    return
  }
  localStorage.setItem(getPendingDeletedKey(userId), JSON.stringify(words))
}

async function applyServerDeletedWords(deletedWords: SyncDeletedWord[]): Promise<void> {
  for (const deletedWord of deletedWords) {
    await wordStore.deleteByText(deletedWord.text, deletedWord.deletedAt)
  }
}

function syncWordToLocal(sw: SyncWord): Word {
  return {
    id: sw.id,
    text: sw.text,
    definitions: Array.isArray(sw.definitions) ? sw.definitions as Word['definitions'] : [],
    pronunciation: sw.pronunciation,
    pronunciationAudio: sw.pronunciationAudio,
    definitionStatus: sw.definitionStatus,
    examples: sw.examples,
    createdAt: sw.createdAt,
    updatedAt: sw.updatedAt,
  }
}

export function queueDeletedWord(text: string, deletedAt = Date.now()): void {
  const userId = authService.getUser()?.id
  const normalizedText = text.trim()
  if (!userId || !normalizedText)
    return

  const pending = readPendingDeleted(userId)
  const existingIndex = pending.findIndex(item => item.text.toLowerCase() === normalizedText.toLowerCase())
  if (existingIndex >= 0) {
    pending[existingIndex] = {
      text: normalizedText,
      deletedAt: Math.max(pending[existingIndex].deletedAt, deletedAt),
    }
  }
  else {
    pending.push({ text: normalizedText, deletedAt })
  }

  writePendingDeleted(pending, userId)
}

export async function mergeServerWordsToLocal(serverWords: SyncWord[]) {
  const localWords = await wordStore.getAll()
  const localByText = new Map(localWords.map(w => [w.text.toLowerCase(), w]))

  for (const sw of serverWords) {
    const key = sw.text.toLowerCase()
    const isPendingDelete = () => readPendingDeleted().some(deleted => deleted.text.toLowerCase() === key)
    if (isPendingDelete())
      continue
    const existing = localByText.get(key)
    if (existing) {
      if (sw.updatedAt > existing.updatedAt) {
        await wordStore.update(existing.id, {
          definitions: Array.isArray(sw.definitions) ? sw.definitions as Word['definitions'] : existing.definitions,
          pronunciation: sw.pronunciation ?? existing.pronunciation,
          pronunciationAudio: sw.pronunciationAudio ?? existing.pronunciationAudio,
          definitionStatus: sw.definitionStatus,
          examples: sw.examples ?? existing.examples,
          updatedAt: sw.updatedAt,
        })
      }
    }
    else {
      await wordStore.add(syncWordToLocal(sw), { shouldInsert: () => !isPendingDelete() })
    }
  }
}

let syncQueue = Promise.resolve()

function runSync(operation: () => Promise<SyncResponse | null>): Promise<SyncResponse | null> {
  const token = authService.getToken()
  if (!token)
    return Promise.resolve(null)

  // Finish applying each response before taking the next request's local snapshot.
  const result = syncQueue.then(() => authService.getToken() === token ? operation() : null)
  syncQueue = result.then(() => {}, () => {})
  return result
}

export const syncService = {
  pushAndMerge(): Promise<SyncResponse | null> {
    return runSync(() => this.sync(true))
  },

  pull(): Promise<SyncResponse | null> {
    return runSync(() => this.sync(false))
  },

  async sync(forcePush: boolean): Promise<SyncResponse | null> {
    try {
      const token = authService.getToken()
      const userId = authService.getUser()?.id
      const since = this.getLastSyncedAt()
      const headers = authService.getAuthHeaders()
      const localWords = forcePush || readPendingDeleted(userId).length ? await wordStore.getAll() : null
      const pendingDeleted = readPendingDeleted(userId)
      const sentDeletes = new Map(pendingDeleted.map(deleted => [deleted.text.toLowerCase(), deleted.deletedAt]))
      // A delete can be queued between reading IndexedDB and forming the request.
      const syncWords = localWords?.filter(word => word.updatedAt > (sentDeletes.get(word.text.toLowerCase()) ?? -Infinity))

      const response = syncWords
        ? await fetch(`${API_URL}/api/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({ words: syncWords, deleted: pendingDeleted, lastSyncedAt: since }),
          })
        : await fetch(since ? `${API_URL}/api/sync?since=${since}` : `${API_URL}/api/sync`, { headers })

      if (!response.ok)
        return null
      const result: SyncResponse = await response.json()
      if (authService.getToken() !== token)
        return null

      await mergeServerWordsToLocal(result.words)
      await applyServerDeletedWords(result.deleted)
      localStorage.setItem(getLastSyncKey(userId), String(result.syncedAt))
      if (syncWords && sentDeletes.size) {
        writePendingDeleted(readPendingDeleted(userId).filter(
          deleted => sentDeletes.get(deleted.text.toLowerCase()) !== deleted.deletedAt,
        ), userId)
      }
      return result
    }
    catch (error) {
      console.error('Failed to sync words:', error)
      return null
    }
  },

  getLastSyncedAt(): number | undefined {
    const scoped = localStorage.getItem(getLastSyncKey())
    if (scoped) {
      const value = Number(scoped)
      return Number.isFinite(value) ? value : undefined
    }

    const legacy = localStorage.getItem(LAST_SYNC_KEY)
    if (!legacy)
      return undefined
    const value = Number(legacy)
    if (!Number.isFinite(value))
      return undefined

    localStorage.setItem(getLastSyncKey(), String(value))
    localStorage.removeItem(LAST_SYNC_KEY)
    return value
  },

  clearSyncState(userId?: string): void {
    localStorage.removeItem(getLastSyncKey(userId))
    localStorage.removeItem(getPendingDeletedKey(userId))
    localStorage.removeItem(LAST_SYNC_KEY)
  },
}
