import { readRequest } from '../shared/parse-request.js'
import { suggest } from './parse-model.js'

export async function parseRequest(text, {
  now = new Date(), timeZone = 'Europe/Moscow', model = process.env.OLLAMA_MODEL
} = {}) {
  const { suggestionText, finish } = readRequest(text, now, timeZone)
  return finish(model && suggestionText ? await suggest(suggestionText, model) : undefined)
}
