// On the shared Site the browser stores ciphertext, even for an unsent
// journal. Only an authenticated reply provides the member's offline key.
// An open tab can resume offline. A new browser session must sign in online.
const slot = 'kadr-tab-cache-v1'
const encoder = new TextEncoder()
let current: string | undefined
let key: Promise<CryptoKey> | undefined
type Envelope = { iv:Uint8Array<ArrayBuffer>; data:ArrayBuffer }

export function selectKey(value?: string) {
  if (value !== current || !value) {
    current = value
    key = undefined
    try {
      if (value) sessionStorage.setItem(slot, value)
      else sessionStorage.removeItem(slot)
    } catch { /* No tab storage in a service worker or a restricted browser. */ }
  }
}

function offlineKey() {
  if (!current) {
    try { current = sessionStorage.getItem(slot) || undefined } catch { return }
  }
  if (!current) return
  const raw = Uint8Array.from(atob(current), c => c.charCodeAt(0))
  return key ??= crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt','decrypt'])
}
const protect = (name:string) => name === 'state' || (name.startsWith('changes:') && !name.endsWith(':public'))

export async function seal(name:string, value:unknown) {
  if (value === undefined || !protect(name)) return value
  const secret = await offlineKey()
  if (!secret) throw new Error('unauthorized')
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name:'AES-GCM', iv, additionalData:encoder.encode(name) },
    secret, encoder.encode(JSON.stringify(value)))
  return { iv, data }
}
export async function unseal(name:string, value:Envelope) {
  if (value === undefined || !protect(name)) return value
  const secret = await offlineKey()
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
