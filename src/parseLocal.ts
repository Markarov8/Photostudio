import { readRequest } from '../shared/parse-request.js'

export function parseLocal(text: string, timeZone: string) {
  return readRequest(text, new Date(), timeZone).finish()
}
