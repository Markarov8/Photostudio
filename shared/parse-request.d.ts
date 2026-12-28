import type { Fields } from '../src/model'

export function readRequest(text: string, now: Date, timeZone: string): {
  suggestionText: string
  finish(hints?: Partial<Pick<Fields, 'title' | 'location' | 'customer'>>): Omit<Fields, 'cover' | 'clarified'>
}
