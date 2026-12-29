import { sqliteTable, text, integer, primaryKey } from 'drizzle-orm/sqlite-core'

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
