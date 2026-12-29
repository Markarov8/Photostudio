// Explicit durable tables, including the original isolated workspaces.
// A restore must never recreate a bearer session or an old rate limit.
export const format = 'studio-d1/1'
export const migration = '0001_team'
export const archiveTables = {
  team_state: ['id','studioId','allowRequests','revision','data','nextCheck'],
  team_accounts: ['userId','login','hash','active','version'],
  team_activity: ['id','at','actor','action','target'],
  workspaces: ['owner','revision','data','nextCheck'],
  shoots: ['owner','id','body','deleted'],
  receipts: ['owner','key','fingerprint','response'],
}
export const pageRows = 100
export const signatureInput = (origin, { at, nonce, table, offset }) =>
  JSON.stringify([format, origin, at, nonce, table, offset])
