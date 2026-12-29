import { z } from 'zod'
import { asDirector } from './users.js'
import { fail } from './security.js'

const details = z.strictObject({
  name: z.string().trim().min(1).max(60),
  color: z.string().regex(/^#[0-9a-f]{6}$/i)
})
const identifier = z.uuid().toLowerCase()
const category = details.extend({ id: identifier })
const label = z.string().trim().max(50)
const labels = z.strictObject({ director: label, photo: label, video: label })

// Changing a translated display name must never change a permission. The
// boolean capabilities in users remain authoritative for all role checks.
export function createCatalog({ db, audit, mutation }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS classes (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS roleNames (
      id INTEGER PRIMARY KEY CHECK(id=1),
      director TEXT NOT NULL, photo TEXT NOT NULL, video TEXT NOT NULL
    ) STRICT;
    INSERT OR IGNORE INTO roleNames VALUES (1,'','','');
  `)
  const select = db.prepare('SELECT id,name,color FROM classes ORDER BY rowid')
  const roles = db.prepare('SELECT director,photo,video FROM roleNames')
  const exists = db.prepare('SELECT 1 FROM classes WHERE id=?')
  const insert = db.prepare('INSERT INTO classes(id,name,color) VALUES(?,?,?)')
  const update = db.prepare('UPDATE classes SET name=?,color=? WHERE id=?')

  function state() {
    return { classes: select.all(), roleNames: roles.get() }
  }
  function checkClass(id) {
    if (id && !exists.get(id)) fail(400, 'invalid')
  }
  function createClass({ id, name, color }) {
    if (exists.get(id)) fail(409, 'duplicate')
    insert.run(id, name, color)
    return id
  }
  function mount(app) {
    app.post('/api/classes', (req, res) => {
      const value = category.parse(req.body)
      res.json(mutation(req, res, value).run(() => {
        createClass(value)
        audit(req.user.id, 'create_class', value.id)
        return value
      }))
    })
    app.post('/api/classes/:id', (req, res) => {
      const id = identifier.parse(req.params.id)
      const value = details.parse(req.body)
      res.json(mutation(req, res, value).run(() => {
        if (!update.run(value.name, value.color, id).changes) fail(404, 'not_found')
        audit(req.user.id, 'edit_class', id)
        return { id, ...value }
      }))
    })
    app.post('/api/roles', asDirector, (req, res) => {
      const names = labels.parse(req.body)
      res.json(mutation(req, res, names).run(() => {
        db.prepare('UPDATE roleNames SET director=?,photo=?,video=?')
          .run(names.director, names.photo, names.video)
        audit(req.user.id, 'role_names')
        return names
      }))
    })
  }
  return { state, checkClass, createClass, mount }
}
