// Explicit opt-in. The normal entry point never seeds the production database.
process.env.DEMO = '1'
await import('./index.js')
