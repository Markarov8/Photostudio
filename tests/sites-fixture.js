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
  const counts = { shootRows: 0, shootQueries: 0, statements: 0 }
  const DB = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql)
      counts.statements++
      return { bind(...args) {
        return {
          first: async () => stmt.get(...args),
          run: async () => stmt.run(...args),
          exec: () => {
            if (!stmt.columns().length) return { meta: stmt.run(...args) }
            const results = stmt.all(...args)
            if (sql.includes('FROM shoots')) {
              counts.shootQueries++
              counts.shootRows += results.length
            }
            return { results }
          },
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
  return { DB, counts, close: () => sqlite.close() }
}
