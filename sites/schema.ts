import { sqliteTable, text, integer, primaryKey, index } from 'drizzle-orm/sqlite-core'

export const workspaces = sqliteTable('workspaces', {
  owner: text('owner').notNull().primaryKey(),
  revision: text('revision').notNull(),
  data: text('data').notNull(),
  nextCheck: integer('nextCheck').notNull(),
})

export const shoots = sqliteTable('shoots', {
  owner: text('owner').notNull(),
  id: integer('id').notNull(),
  body: text('body').notNull(),
  deleted: integer('deleted').notNull(),
}, t => [primaryKey({ columns: [t.owner, t.id] })])

export const receipts = sqliteTable('receipts', {
  owner: text('owner').notNull(),
  key: text('key').notNull(),
  fingerprint: text('fingerprint').notNull(),
  response: text('response').notNull(),
}, t => [primaryKey({ columns: [t.owner, t.key] })])

// The historical per-visitor workspaces are left intact. New events use
// a random team namespace. Accounts and sessions never enter client state.
export const teamState = sqliteTable('team_state', {
  id: integer('id').primaryKey(),
  studioId: text('studioId').notNull(),
  allowRequests: integer('allowRequests').notNull(),
  revision: text('revision').notNull(),
  data: text('data').notNull(),
  nextCheck: integer('nextCheck').notNull(),
})

export const accounts = sqliteTable('team_accounts', {
  userId: integer('userId').primaryKey(),
  login: text('login').notNull().unique(),
  hash: text('hash').notNull(),
  active: integer('active').notNull(),
  version: text('version').notNull(),
})

export const sessions = sqliteTable('team_sessions', {
  digest: text('digest').primaryKey(),
  userId: integer('userId').notNull().references(() => accounts.userId),
  version: text('version').notNull(),
  client: text('client').notNull(),
  expires: integer('expires').notNull(),
}, t => [index('team_sessions_user').on(t.userId), index('team_sessions_expires').on(t.expires)])

export const limits = sqliteTable('team_limits', {
  bucket: text('bucket').primaryKey(),
  hits: integer('hits').notNull(),
  expires: integer('expires').notNull(),
}, t => [index('team_limits_expires').on(t.expires)])

export const activity = sqliteTable('team_activity', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  at: integer('at').notNull(),
  actor: integer('actor'),
  action: text('action').notNull(),
  target: integer('target'),
})
