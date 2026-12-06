import type { Word } from '@words/shared'
import type { WordRecord } from './schema'
import { db } from './schema'

function toWord(record: WordRecord): Word {
  return {
    id: record.id,
    text: record.text,
    definitions: record.definitions,
    pronunciation: record.pronunciation,
    pronunciationAudio: record.pronunciationAudio,
    definitionStatus: record.definitionStatus,
    examples: record.examples,
    sourceUrl: record.sourceUrl,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function wordsByText(text: string) {
  return db.words.where('text').equalsIgnoreCase(text.trim())
}

type OnLastRemoved = (text: string, deletedAt: number) => void

export const wordStore = {
  async add(word: Word, { correction, shouldInsert, restoreLegacyDuplicate }: {
    correction?: { id: string, onLastRemoved: OnLastRemoved }
    shouldInsert?: () => boolean
    restoreLegacyDuplicate?: boolean
  } = {}) {
    return db.transaction('rw', db.words, async () => {
      const previous = correction && await db.words.get(correction.id)
      if (correction && (!previous || previous.definitionStatus !== 'not_found'))
        return undefined

      const existing = restoreLegacyDuplicate ? await db.words.get(word.id) : await wordsByText(word.text).first()
      if (existing)
        return { word: toWord(existing), isDuplicate: true }
      if (shouldInsert && !shouldInsert())
        return undefined

      if (previous && correction) {
        const updatedAt = Math.max(word.updatedAt, previous.updatedAt + 1)
        const lastOfOldText = await wordsByText(previous.text).count() === 1
        const corrected = { ...word, id: previous.id, createdAt: previous.createdAt, updatedAt }
        await db.words.put(corrected)
        if (lastOfOldText)
          correction.onLastRemoved(previous.text, updatedAt)
        return { word: corrected, isDuplicate: false }
      }

      await db.words.add(word)
      return { word, isDuplicate: false }
    })
  },

  async getAll(): Promise<Word[]> {
    const records = await db.words.orderBy('createdAt').reverse().toArray()
    return records.map(toWord)
  },

  async update(id: string, changes: Partial<WordRecord>): Promise<void> {
    await db.words.update(id, { ...changes, updatedAt: changes.updatedAt ?? Date.now() })
  },

  async delete(id: string, onLastRemoved?: OnLastRemoved) {
    return db.transaction('rw', db.words, async () => {
      const word = await db.words.get(id)
      const deletedAt = Math.max(Date.now(), word?.updatedAt ?? 0)
      const hadDuplicate = word ? await wordsByText(word.text).count() > 1 : false
      await db.words.delete(id)
      // Sync deletes by text, so deleting one legacy duplicate must stay local.
      if (word && !hadDuplicate)
        onLastRemoved?.(word.text, deletedAt)
      return { deletedAt, hadDuplicate }
    })
  },

  async deleteByText(text: string, deletedAt: number): Promise<void> {
    await db.words.where('text').equalsIgnoreCase(text).and(word => word.updatedAt <= deletedAt).delete()
  },

  async findByText(text: string): Promise<Word | undefined> {
    const record = await wordsByText(text).first()
    return record ? toWord(record) : undefined
  },

  async getPending(): Promise<Word[]> {
    const records = await db.words.where('definitionStatus').equals('pending').toArray()
    return records.map(toWord)
  },

  async clearAll(): Promise<void> {
    await db.words.clear()
  },
}
