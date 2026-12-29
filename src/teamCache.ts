// The site never persists a password or a reusable login cookie in this store.
// A trusted device can reopen the local copy until the current login expires.
// IndexedDB clones a non-exportable browser CryptoKey, never a base64 string.
const encoder = new TextEncoder()
export type Grant = { key:CryptoKey; expires:number }
type Envelope = { iv:Uint8Array<ArrayBuffer>; data:ArrayBuffer }
let active: Grant | undefined

export function selectKey(entry?:Grant) {
  active = entry && entry.expires > Date.now() ? entry : undefined
  try { sessionStorage.removeItem('kadr-tab-cache-v1') } catch { /* worker or private browser */ }
}
export function grant() {
  if (active && active.expires <= Date.now()) active = undefined
  return active
}
export async function authorize(value:string, expires:number) {
  const raw = Uint8Array.from(atob(value), c => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt'])
  raw.fill(0)
  selectKey({ key, expires })
  return grant()
}
const protect = (name:string) => name === 'state' || (name.startsWith('changes:') && !name.endsWith(':public'))

export async function seal(name:string, value:unknown) {
  if (value === undefined || !protect(name)) return value
  const secret = grant()?.key
  if (!secret) throw new Error('unauthorized')
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name:'AES-GCM', iv, additionalData:encoder.encode(name) },
    secret, encoder.encode(JSON.stringify(value)))
  return { iv, data }
}
export async function unseal(name:string, value:Envelope) {
  if (value === undefined || !protect(name)) return value
  const secret = grant()?.key
  if (!secret) return
  try {
    const bytes = await crypto.subtle.decrypt({ name:'AES-GCM', iv:value.iv, additionalData:encoder.encode(name) },
      secret, value.data)
    return JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    // Another account on the same device cannot open this snapshot.
    return undefined
  }
}
