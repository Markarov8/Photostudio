import { z } from 'zod'

export const details = z.strictObject({
  name: z.string().trim().min(1).max(60),
  color: z.string().regex(/^#[0-9a-f]{6}$/i)
})
export const identifier = z.uuid().toLowerCase()
export const category = details.extend({ id: identifier })
const label = z.string().trim().max(50)
export const labels = z.strictObject({ director: label, photo: label, video: label })
