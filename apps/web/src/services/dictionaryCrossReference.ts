import type { DictionaryDefinition } from '@words/shared'

const headword = String.raw`(\p{L}[\p{L}\p{M}]*(?:['’-]\p{L}[\p{L}\p{M}]*)*)\.?$`
const formPattern = new RegExp(`^(?:plural|simple past(?: and past participle)?|past participle|present participle(?: and gerund)?|gerund|third-person singular simple present(?: indicative)?|comparative|superlative) of ${headword}`, 'iu')
const adjectivePattern = new RegExp(String.raw`^(?:of or relating to|pertaining to|of, pertaining to, or connected with) (?:an? )?(?!(?:a|an|the)\.?$)${headword}`, 'iu')

export function getDictionaryCrossReference(word: string, partOfSpeech: string, sense: DictionaryDefinition): { target: string, kind: 'form' | 'adjective' } | undefined {
  const isForm = Array.isArray(sense.tags) && sense.tags.includes('form of')
  const pattern = isForm ? formPattern : partOfSpeech === 'adjective' ? adjectivePattern : undefined
  const target = typeof sense.definition === 'string' && pattern?.exec(sense.definition.trim().normalize('NFC'))?.[1]
  if (!target || target.length > 100 || target.toLowerCase() === word.trim().normalize('NFC').toLowerCase())
    return undefined

  return { target, kind: isForm ? 'form' : 'adjective' }
}
