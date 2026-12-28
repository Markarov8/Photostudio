// Streams only invalidate a tab's view. Every fetch of actual data still
// passes through normal session and role checks, including on reconnect.
export function createEvents(db) {
  const streams = new Map()
  const valid = db.prepare('SELECT 1 FROM sessions WHERE id=? AND expires>?')
  const refresh = 'event: refresh\ndata: 1\n\n'
  let timer

  function remove(res) {
    streams.delete(res)
    if (!streams.size) {
      clearInterval(timer)
      timer = undefined
    }
  }

  function publish(changed) {
    const now = Date.now()
    for (const [res, sessionId] of streams) {
      const revoked = !valid.get(sessionId, now)
      // Drop slow consumers instead of accumulating an unbounded write queue.
      const writable = res.write(changed || revoked ? refresh : ': alive\n\n')
      if (revoked || !writable) {
        remove(res)
        res.end()
      }
    }
  }

  function subscribe(req, res) {
    res.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no'
    })
    if (req.method === 'HEAD') return res.end()
    streams.set(res, req.sessionId)
    res.once('close', () => remove(res))
    res.write(': connected\nretry: 5000\n\n')
    if (!timer) {
      timer = setInterval(() => publish(false), 20000)
      timer.unref()
    }
  }

  function onWrite(req, res, next) {
    if (req.method === 'POST' && req.path !== '/parse') {
      res.once('finish', () => {
        if (!res.locals.replayed && res.statusCode >= 200 && res.statusCode < 300) publish(true)
      })
    }
    next()
  }

  function disconnect() {
    for (const res of streams.keys()) {
      remove(res)
      res.end()
    }
  }
  return { subscribe, onWrite, disconnect, notify: () => publish(true) }
}
