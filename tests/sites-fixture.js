import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'

// In-memory D1 test double. Run the exact migration and SQL, not a stub of
// the application routes. Each batch executes as an indivisible transaction.
export function database() {
  const sqlite = new DatabaseSync(':memory:')
  const folder = new URL('../drizzle/', import.meta.url)
  for (const { tag } of JSON.parse(readFileSync(new URL('meta/_journal.json', folder))).entries) {
    sqlite.exec(readFileSync(new URL(tag + '.sql', folder),'utf8'))
  }
  const DB = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql)
      return { bind(...args) {
        return {
          first: async () => stmt.get(...args),
          run: async () => stmt.run(...args),
          exec: () => stmt.columns().length ? { results: stmt.all(...args) } : { meta: stmt.run(...args) },
        }
      } }
    },
    async batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const rows = statements.map(s => s.exec())
        sqlite.exec('COMMIT')
        return rows
      } catch (e) { sqlite.exec('ROLLBACK'); throw e }
    },
  }
  return { DB, close: () => sqlite.close() }
}
