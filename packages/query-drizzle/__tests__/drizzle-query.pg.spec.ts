import { GroupBy, SortDirection } from '@ptc-org/nestjs-query-core'
import { defineRelations } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { integer, pgTable, serial, timestamp, varchar } from 'drizzle-orm/pg-core'
import { Pool } from 'pg'

import { DrizzleQueryService } from '../src'

// Reuses the postgres service from examples/docker-compose.yml (port 5436, trust auth).
const PG_URL = process.env.DRIZZLE_PG_URL ?? 'postgres://nestjs_query@localhost:5436/postgres'

const users = pgTable('drizzle_test_users', {
  id: serial('id').primaryKey(),
  name: varchar('name').notNull(),
  age: integer('age'),
  createdAt: timestamp('created_at').notNull().defaultNow()
})

const todoItems = pgTable('drizzle_test_todo_items', {
  id: serial('id').primaryKey(),
  title: varchar('title').notNull(),
  userId: integer('user_id').references(() => users.id)
})

const relations = defineRelations({ users, todoItems }, (r) => ({
  users: { todoItems: r.many.todoItems() },
  todoItems: { user: r.one.users({ from: r.todoItems.userId, to: r.users.id }) }
}))

class UserDto {
  name!: string
}
class TodoItemDto {
  title!: string
}

const pool = new Pool({ connectionString: PG_URL })
let pgAvailable = true
try {
  await pool.query('select 1')
} catch {
  pgAvailable = false
}

describe.skipIf(!pgAvailable)('DrizzleQueryService - Postgres', () => {
  let usersService: DrizzleQueryService<{ id: number; name: string; age: number | null }>
  let todosService: DrizzleQueryService<{ id: number; title: string; userId: number }>

  beforeAll(async () => {
    await pool.query('DROP TABLE IF EXISTS drizzle_test_todo_items')
    await pool.query('DROP TABLE IF EXISTS drizzle_test_users')
    await pool.query(`
      CREATE TABLE drizzle_test_users (id SERIAL PRIMARY KEY, name VARCHAR NOT NULL, age INTEGER, created_at TIMESTAMP NOT NULL DEFAULT NOW());
      CREATE TABLE drizzle_test_todo_items (id SERIAL PRIMARY KEY, title VARCHAR NOT NULL, user_id INTEGER REFERENCES drizzle_test_users(id));
    `)
    const db = drizzle({ client: pool, relations })
    usersService = new DrizzleQueryService<typeof users.$inferSelect>({
      db,
      table: users,
      relationsKey: 'users',
      relations
    })
    todosService = new DrizzleQueryService<typeof todoItems.$inferSelect>({
      db,
      table: todoItems,
      relationsKey: 'todoItems',
      relations
    })
  })

  afterAll(async () => {
    await pool.query('DROP TABLE IF EXISTS drizzle_test_todo_items')
    await pool.query('DROP TABLE IF EXISTS drizzle_test_users')
    await pool.end()
  })

  it('creates, reads, updates and deletes rows', async () => {
    const created = await usersService.createOne({ name: 'Ada', age: 36 })
    expect(created.id).toBeGreaterThan(0)

    expect((await usersService.getById(created.id)).name).toBe('Ada')

    const updated = await usersService.updateOne(created.id, { age: 37 })
    expect(updated.age).toBe(37)

    const deleted = await usersService.deleteOne(created.id)
    expect(deleted.name).toBe('Ada')
    await expect(usersService.getById(created.id)).rejects.toThrow()
  })

  it('filters with nested and/or', async () => {
    const [ada] = await usersService.createMany([
      { name: 'Ada Lovelace', age: 36 },
      { name: 'Grace Hopper', age: 45 },
      { name: 'Hedy Lamarr', age: null }
    ])
    expect(ada.age).toBe(36)

    const rows = await usersService.query({
      filter: {
        or: [{ name: { like: 'Grace%' } }, { and: [{ age: { gte: 30 } }, { age: { lt: 40 } }] }]
      },
      sorting: [{ field: 'id', direction: SortDirection.ASC }]
    })
    expect(rows.map((u) => u.name)).toEqual(['Ada Lovelace', 'Grace Hopper'])
    expect(rows.length).toBeGreaterThanOrEqual(2)

    const nulls = await usersService.query({ filter: { age: { is: null } } })
    expect(nulls.map((u) => u.name)).toContain('Hedy Lamarr')
  })

  it('matches iLike case-insensitively on Postgres', async () => {
    await usersService.createMany([{ name: 'Ada Lovelace' }])
    const rows = await usersService.query({ filter: { name: { iLike: 'ADA%' } } })
    expect(rows.map((u) => u.name)).toContain('Ada Lovelace')
    const notRows = await usersService.query({ filter: { name: { notILike: 'ADA%' } } })
    expect(notRows.map((u) => u.name)).not.toContain('Ada Lovelace')
  })

  it('queries relations through the relational query API', async () => {
    const [ada] = await usersService.query({ filter: { name: { eq: 'Ada Lovelace' } } })
    await todosService.createMany([
      { title: 'Ada - analytic engine', userId: ada.id },
      { title: 'Ada - notes', userId: ada.id }
    ])

    const todos = await usersService.queryRelations(TodoItemDto, 'todoItems', ada, {
      filter: { title: { like: '%Ada%' } },
      sorting: [{ field: 'title', direction: SortDirection.ASC }],
      paging: { limit: 1 }
    })
    expect(todos.map((t) => t.title)).toEqual(['Ada - analytic engine'])

    const [todo] = await todosService.query({ filter: { title: { eq: 'Ada - notes' } } })
    const user = await todosService.findRelation(UserDto, 'user', todo)
    expect(user?.name).toBe('Ada Lovelace')
  })

  it('counts relations with a grouped SQL COUNT', async () => {
    const all = await usersService.query({ filter: {}, sorting: [{ field: 'id', direction: SortDirection.ASC }] })
    const map = await usersService.countRelations(TodoItemDto, 'todoItems', all, { title: { like: '%Ada%' } })
    expect(map.get(all[0])).toBe(2)
  })

  it('groups aggregates by a date part on Postgres', async () => {
    await usersService.createMany([
      { name: 'Ada', age: 36 },
      { name: 'Grace', age: 45 }
    ])
    const result = await usersService.aggregate(
      {},
      { count: [{ field: 'id', args: {} }], groupBy: [{ field: 'createdAt', args: { by: GroupBy.DAY } }] }
    )
    expect(result).toHaveLength(1)
    // the pg driver returns the truncated bucket as a Date at local midnight
    const bucket = result[0].groupBy?.createdAt
    expect(new Date(bucket as string).toDateString()).toBe(new Date().toDateString())
  })

  it('matches iLike case-insensitively on relation reads on Postgres', async () => {
    const [ada] = await usersService.query({ filter: { name: { eq: 'Ada Lovelace' } } })
    await todosService.createMany([
      { title: 'Ada - Analytic Engine', userId: ada.id },
      { title: 'Grace - Compiler', userId: ada.id }
    ])
    const matching = await usersService.queryRelations(TodoItemDto, 'todoItems', ada, { filter: { title: { iLike: 'ada%' } } })
    expect(matching.map((t) => t.title)).toContain('Ada - Analytic Engine')
    const notMatching = await usersService.queryRelations(TodoItemDto, 'todoItems', ada, {
      filter: { title: { notILike: 'ada%' } }
    })
    expect(notMatching.map((t) => t.title)).toContain('Grace - Compiler')
    expect(notMatching.map((t) => t.title)).not.toContain('Ada - Analytic Engine')
  })
})
