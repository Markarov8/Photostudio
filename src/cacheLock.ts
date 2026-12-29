// Older WebViews may allow IndexedDB but lack Web Locks. Claim ownership
// atomically in that same database and let an abandoned lease time out.
type Lease = { owner:string; until:number }
const leaseMs = 15000
let storageOwner: string | undefined
const record = (name:string) => 'lease:' + name

export async function locked<T>(db:IDBDatabase, name:string, action:()=>Promise<T>):Promise<T> {
  const owner = crypto.randomUUID()
  const exchange = (op:'acquire'|'renew'|'release') => new Promise<boolean>((resolve,reject) => {
    const tx = db.transaction('studio','readwrite')
    const table = tx.objectStore('studio')
    const r = table.get(record(name))
    let matched = false
    r.onsuccess = () => {
      const current = r.result as Lease | undefined
      if (op === 'acquire' ? current && current.until > Date.now() : current?.owner !== owner) return
      matched = true
      if (op === 'release') table.delete(record(name))
      else table.put({owner,until:Date.now()+leaseMs}, record(name))
    }
    tx.oncomplete = () => resolve(matched)
    tx.onabort = () => reject(new Error('storage'))
  })
  while (!await exchange('acquire')) await new Promise(resolve=>setTimeout(resolve,35+Math.random()*40))
  if (name==='data') storageOwner=owner
  const heartbeat=setInterval(()=>{void exchange('renew').catch(()=>{})}, leaseMs/3)
  try {
    return await action()
  } finally {
    clearInterval(heartbeat)
    if (name==='data') storageOwner=undefined
    await exchange('release')
  }
}

// A long-suspended tab cannot overwrite a journal written after it lost its
// lease. Validate the token within the very same transaction as the writes.
export function writeIfOwned(tx:IDBTransaction, write:()=>void) {
  const owner=storageOwner
  if (!owner) { write(); return }
  const r=tx.objectStore('studio').get(record('data'))
  r.onsuccess=()=>{
    if (r.result?.owner!==owner) tx.abort()
    else write()
  }
}
