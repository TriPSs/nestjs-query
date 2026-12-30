import { BadRequestException, NotFoundException } from '@nestjs/common'
import { GroupBy, SortDirection, SortNulls } from '@ptc-org/nestjs-query-core'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { int, mysqlTable, varchar } from 'drizzle-orm/mysql-core'
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { type DrizzleDatabase, DrizzleQueryService } from '../src'

const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  age: integer('age')
})

describe('DrizzleQueryService - CRUD', () => {
  let service: DrizzleQueryService<{ id: number; name: string; age: number | null }>

  beforeEach(() => {
    const client = new Database(':memory:')
    client.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, age INTEGER);
    `)
    const db = drizzle({ client })
    service = new DrizzleQueryService<typeof users.$inferSelect>({ db, table: users })
  })

  it('createOne inserts and returns the row', async () => {
    const created = await service.createOne({ name: 'Ada', age: 36 })
    expect(created.id).toBe(1)
    const found = await service.findById(1)
    expect(found?.name).toBe('Ada')
  })

  it('createMany inserts several rows and returns them', async () => {
    const created = await service.createMany([
      { name: 'Ada', age: 36 },
      { name: 'Grace', age: 45 }
    ])
    expect(created).toHaveLength(2)
    expect(created.map((u) => u.name)).toEqual(['Ada', 'Grace'])
  })

  it('findById returns undefined when missing', async () => {
    const found = await service.findById(42)
    expect(found).toBeUndefined()
  })

  it('getById rejects with NotFoundException when the record is missing', async () => {
    await expect(service.getById(42)).rejects.toBeInstanceOf(NotFoundException)
  })

  it('updateOne rejects with NotFoundException when the record is missing', async () => {
    await expect(service.updateOne(42, { age: 37 })).rejects.toBeInstanceOf(NotFoundException)
  })

  it('deleteOne rejects with NotFoundException when the record is missing', async () => {
    await expect(service.deleteOne(42)).rejects.toBeInstanceOf(NotFoundException)
  })

  it('query returns all rows', async () => {
    await service.createMany([
      { name: 'Ada', age: 36 },
      { name: 'Grace', age: 45 }
    ])
    const rows = await service.query({ filter: {} })
    expect(rows).toHaveLength(2)
  })

  it('query applies sorting', async () => {
    await service.createMany([
      { name: 'Grace', age: 45 },
      { name: 'Ada', age: 36 }
    ])
    const rows = await service.query({
      filter: {},
      sorting: [{ field: 'name', direction: SortDirection.ASC }]
    })
    expect(rows.map((u) => u.name)).toEqual(['Ada', 'Grace'])
  })

  it('query applies offset paging', async () => {
    await service.createMany([
      { name: 'Ada', age: 36 },
      { name: 'Grace', age: 45 }
    ])
    const rows = await service.query({ filter: {}, paging: { limit: 1, offset: 1 } })
    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe('Grace')
  })

  it('count returns the number of matching rows', async () => {
    await service.createMany([
      { name: 'Ada', age: 36 },
      { name: 'Grace', age: 45 }
    ])
    expect(await service.count({})).toBe(2)
  })

  it('updateOne updates and returns the row', async () => {
    await service.createOne({ name: 'Ada', age: 36 })
    const updated = await service.updateOne(1, { age: 37 })
    expect(updated.age).toBe(37)
    expect(updated.name).toBe('Ada')
  })

  it('updateMany updates by filter and returns the updated count', async () => {
    await service.createMany([
      { name: 'Ada', age: 36 },
      { name: 'Grace', age: 45 }
    ])
    const result = await service.updateMany({ age: 40 }, { age: { gt: 40 } })
    expect(result.updatedCount).toBe(1)
    expect(await service.count({ age: { eq: 40 } })).toBe(1)
  })

  it('deleteOne returns the deleted row', async () => {
    await service.createOne({ name: 'Ada', age: 36 })
    const deleted = await service.deleteOne(1)
    expect(deleted.name).toBe('Ada')
    expect(await service.count({})).toBe(0)
  })

  it('updateOne applies the filter option', async () => {
    await service.createOne({ name: 'Ada', age: 36 })
    const updated = await service.updateOne(1, { age: 37 }, { filter: { name: { eq: 'Ada' } } })
    expect(updated.age).toBe(37)
  })

  it('updateOne rejects with NotFoundException when the filter excludes the record', async () => {
    await service.createOne({ name: 'Ada', age: 36 })
    await expect(service.updateOne(1, { age: 37 }, { filter: { name: { eq: 'Grace' } } })).rejects.toBeInstanceOf(
      NotFoundException
    )
    expect(await service.count({ age: { eq: 36 } })).toBe(1)
  })

  it('deleteOne rejects with NotFoundException when the filter excludes the record', async () => {
    await service.createOne({ name: 'Ada', age: 36 })
    await expect(service.deleteOne(1, { filter: { name: { eq: 'Grace' } } })).rejects.toBeInstanceOf(NotFoundException)
    expect(await service.count({})).toBe(1)
  })

  it('deleteOne rejects when soft delete is requested instead of deleting permanently', async () => {
    await service.createOne({ name: 'Ada', age: 36 })
    await expect(service.deleteOne(1, { useSoftDelete: true })).rejects.toThrow(/Soft delete/)
    expect(await service.count({})).toBe(1)
  })

  it('deleteMany rejects when soft delete is requested instead of deleting permanently', async () => {
    await service.createMany([
      { name: 'Ada', age: 36 },
      { name: 'Grace', age: 45 }
    ])
    await expect(service.deleteMany({}, { useSoftDelete: true })).rejects.toThrow(/Soft delete/)
    expect(await service.count({})).toBe(2)
  })

  it('deleteMany deletes by filter and returns the deleted count', async () => {
    await service.createMany([
      { name: 'Ada', age: 36 },
      { name: 'Grace', age: 45 }
    ])
    const result = await service.deleteMany({ age: { gt: 40 } })
    expect(result.deletedCount).toBe(1)
    expect(await service.count({})).toBe(1)
  })

  it('aggregate returns count, sum, avg, min and max', async () => {
    await service.createMany([
      { name: 'Ada', age: 36 },
      { name: 'Grace', age: 45 },
      { name: 'Hedy', age: null }
    ])
    const [result] = await service.aggregate(
      { name: { neq: 'Hedy' } },
      {
        count: [{ field: 'id', args: {} }],
        sum: [{ field: 'age', args: {} }],
        avg: [{ field: 'age', args: {} }],
        min: [{ field: 'age', args: {} }],
        max: [{ field: 'age', args: {} }]
      }
    )
    expect(result.count).toEqual({ id: 2 })
    expect(result.sum).toEqual({ age: 81 })
    expect(result.avg).toEqual({ age: 40.5 })
    expect(result.min).toEqual({ age: 36 })
    expect(result.max).toEqual({ age: 45 })
  })

  it('aggregate groups by a field', async () => {
    await service.createMany([
      { name: 'Ada', age: 36 },
      { name: 'Grace', age: 45 },
      { name: 'Hedy', age: 36 }
    ])
    const result = await service.aggregate({}, { count: [{ field: 'id', args: {} }], groupBy: [{ field: 'age', args: {} }] })
    const byAge = new Map(result.map((r) => [r.groupBy?.age, r.count?.id]))
    expect(byAge.get(36)).toBe(2)
    expect(byAge.get(45)).toBe(1)
  })

  it('aggregate rejects with BadRequestException when no aggregate fields are given', async () => {
    await expect(service.aggregate({}, {})).rejects.toBeInstanceOf(BadRequestException)
  })

  it('query sorts nulls first when SortNulls.NULLS_FIRST is given', async () => {
    await service.createMany([
      { name: 'Ada', age: 36 },
      { name: 'Grace', age: null },
      { name: 'Hedy', age: 45 }
    ])
    const rows = await service.query({
      filter: {},
      sorting: [{ field: 'age', direction: SortDirection.DESC, nulls: SortNulls.NULLS_FIRST }]
    })
    expect(rows.map((r) => r.name)).toEqual(['Grace', 'Hedy', 'Ada'])
  })

  it('rejects tables whose primary key is not a single column with an explicit error', async () => {
    const composite = sqliteTable(
      'composite',
      {
        a: integer('a'),
        b: integer('b')
      },
      (t) => [primaryKey({ columns: [t.a, t.b] })]
    )
    const db = drizzle({ client: new Database(':memory:') })
    const svc = new DrizzleQueryService<{ a: number; b: number }>({ db, table: composite })
    await expect(svc.findById(1)).rejects.toThrow('single primary key column')
  })

  it('rejects writes on mysql with an explicit error', async () => {
    const mysqlUsers = mysqlTable('mysql_users', {
      id: int('id').autoincrement().primaryKey(),
      name: varchar('name', { length: 50 }).notNull()
    })
    // the guard fires from the table dialect before any query runs, so no client is needed
    const svc = new DrizzleQueryService<{ id: number; name: string }>({ db: {} as DrizzleDatabase, table: mysqlUsers })
    await expect(svc.createOne({ name: 'Ada' })).rejects.toThrow(/MySQL/)
    await expect(svc.updateMany({}, {})).rejects.toThrow(/MySQL/)
    await expect(svc.deleteMany({})).rejects.toThrow(/MySQL/)
  })

  it('rejects SortNulls on mysql with an explicit error', () => {
    const mysqlUsers = mysqlTable('mysql_users', {
      id: int('id').autoincrement().primaryKey(),
      name: varchar('name', { length: 50 }).notNull()
    })
    const svc = new DrizzleQueryService<{ id: number; name: string }>({ db: {} as DrizzleDatabase, table: mysqlUsers })
    expect(() =>
      (svc as unknown as { buildOrderBy: (s: unknown) => unknown }).buildOrderBy([
        { field: 'name', direction: SortDirection.ASC, nulls: SortNulls.NULLS_FIRST }
      ])
    ).toThrow(/MySQL/)
    expect(() =>
      (svc as unknown as { buildRelationsOrderBy: (s: unknown) => unknown }).buildRelationsOrderBy([
        { field: 'name', direction: SortDirection.ASC, nulls: SortNulls.NULLS_FIRST }
      ])
    ).toThrow(/MySQL/)
  })
})

describe('DrizzleQueryService - aggregate group by date', () => {
  const events = sqliteTable('events', {
    id: integer('id').primaryKey({ autoIncrement: true }),
    happenedAt: text('happened_at').notNull(),
    label: text('label').notNull()
  })

  let service: DrizzleQueryService<{ id: number; happenedAt: string; label: string }>

  beforeEach(() => {
    const client = new Database(':memory:')
    client.exec('CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, happened_at TEXT NOT NULL, label TEXT NOT NULL);')
    service = new DrizzleQueryService<typeof events.$inferSelect>({ db: drizzle({ client }), table: events })
  })

  it('groups by month of a date column', async () => {
    await service.createMany([
      { happenedAt: '2026-01-05', label: 'a' },
      { happenedAt: '2026-01-20', label: 'b' },
      { happenedAt: '2026-02-11', label: 'c' }
    ])
    const result = await service.aggregate(
      {},
      { count: [{ field: 'id', args: {} }], groupBy: [{ field: 'happenedAt', args: { by: GroupBy.MONTH } }] }
    )
    const byMonth = new Map(result.map((r) => [r.groupBy?.happenedAt, r.count?.id]))
    expect(byMonth.get('2026-01')).toBe(2)
    expect(byMonth.get('2026-02')).toBe(1)
  })
})
