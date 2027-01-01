import { Filter, SortDirection, SortNulls } from '@ptc-org/nestjs-query-core'
import Database from 'better-sqlite3'
import { defineRelations } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { DrizzleQueryService } from '../src'

const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull()
})

const todoItems = sqliteTable('todo_items', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  userId: integer('user_id').references(() => users.id),
  dueAt: text('due_at')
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

describe('DrizzleQueryService - read relations', () => {
  let usersService: DrizzleQueryService<{ id: number; name: string }>
  let todosService: DrizzleQueryService<{ id: number; title: string; userId: number }>

  beforeEach(async () => {
    const client = new Database(':memory:')
    client.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
      CREATE TABLE todo_items (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, user_id INTEGER REFERENCES users(id), due_at TEXT);
    `)
    const db = drizzle({ client, relations })
    usersService = new DrizzleQueryService<typeof users.$inferSelect>({ db, table: users, relationsKey: 'users', relations })
    todosService = new DrizzleQueryService<typeof todoItems.$inferSelect>({
      db,
      table: todoItems,
      relationsKey: 'todoItems'
    })

    const [ada, grace] = await usersService.createMany([{ name: 'Ada' }, { name: 'Grace' }])
    await todosService.createMany([
      { title: 'Ada - analytic engine', userId: ada.id },
      { title: 'Ada - notes', userId: ada.id, dueAt: '2026-01-02' },
      { title: 'Ada - zzz', userId: ada.id },
      { title: 'Grace - compiler', userId: grace.id }
    ])
  })

  it('findRelation returns the related row for a single DTO', async () => {
    const todos = await todosService.query({ filter: { title: { eq: 'Grace - compiler' } } })
    const user = await todosService.findRelation(UserDto, 'user', todos[0])
    expect(user?.name).toBe('Grace')
  })

  it('findRelation returns a Map for an array of DTOs', async () => {
    const todos = await todosService.query({ filter: { title: { like: 'Ada%' } } })
    const map = await todosService.findRelation(UserDto, 'user', todos)
    const names = todos.map((t) => map.get(t)?.name)
    expect(names).toEqual(['Ada', 'Ada', 'Ada'])
  })

  it('queryRelations returns the related rows for a single DTO', async () => {
    const [ada] = await usersService.query({ filter: { name: { eq: 'Ada' } } })
    const todos = await usersService.queryRelations(TodoItemDto, 'todoItems', ada, { filter: {} })
    expect(todos).toHaveLength(3)
  })

  it('queryRelations applies filter, sorting and paging on the relations', async () => {
    const [ada] = await usersService.query({ filter: { name: { eq: 'Ada' } } })
    const todos = await usersService.queryRelations(TodoItemDto, 'todoItems', ada, {
      filter: { title: { like: '%Ada%' } },
      sorting: [{ field: 'title', direction: SortDirection.DESC }],
      paging: { limit: 1 }
    })
    expect(todos.map((t) => t.title)).toEqual(['Ada - zzz'])
  })

  it('queryRelations returns a Map for an array of DTOs', async () => {
    const all = await usersService.query({ filter: {}, sorting: [{ field: 'id', direction: SortDirection.ASC }] })
    const map = await usersService.queryRelations(TodoItemDto, 'todoItems', all, { filter: {} })
    expect(map.get(all[0])).toHaveLength(3)
    expect(map.get(all[1])).toHaveLength(1)
  })

  it('queryRelations returns single rows for a belongs-to array on the fallback path', async () => {
    const todos = await todosService.query({ filter: { title: { like: 'Ada%' } } })
    const map = await todosService.queryRelations(UserDto, 'user', todos, {})
    expect(map.get(todos[0])).toEqual([{ id: todos[0].userId, name: 'Ada' }])
  })

  it('findRelation rejects a many-side relation with an explicit error', async () => {
    const [ada] = await usersService.query({ filter: { name: { eq: 'Ada' } } })
    await expect(usersService.findRelation(TodoItemDto, 'todoItems', ada)).rejects.toThrow(/queryRelations/)
    await expect(usersService.findRelation(TodoItemDto, 'todoItems', [ada])).rejects.toThrow(/queryRelations/)
  })

  it('queryRelations honors SortNulls on relations', async () => {
    const [ada] = await usersService.query({ filter: { name: { eq: 'Ada' } } })
    const last = await usersService.queryRelations(TodoItemDto, 'todoItems', ada, {
      sorting: [{ field: 'dueAt', direction: SortDirection.ASC, nulls: SortNulls.NULLS_LAST }]
    })
    expect(last.map((t) => t.title)).toEqual(['Ada - notes', 'Ada - analytic engine', 'Ada - zzz'])
    const first = await usersService.queryRelations(TodoItemDto, 'todoItems', ada, {
      sorting: [{ field: 'dueAt', direction: SortDirection.ASC, nulls: SortNulls.NULLS_FIRST }]
    })
    expect(first.map((t) => t.title)).toEqual(['Ada - analytic engine', 'Ada - zzz', 'Ada - notes'])
  })

  it('countRelations counts relations for a single DTO', async () => {
    const [ada] = await usersService.query({ filter: { name: { eq: 'Ada' } } })
    expect(await usersService.countRelations(TodoItemDto, 'todoItems', ada, {})).toBe(3)
  })

  it('countRelations returns a Map of counts for an array of DTOs', async () => {
    const all = await usersService.query({ filter: {} })
    const map = await usersService.countRelations(TodoItemDto, 'todoItems', all, {})
    expect(map.get(all[0])).toBe(3)
    expect(map.get(all[1])).toBe(1)
  })

  it('countRelations issues a SQL COUNT instead of loading rows when the relations schema is provided', async () => {
    const client = new Database(':memory:')
    client.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
      CREATE TABLE todo_items (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, user_id INTEGER REFERENCES users(id), due_at TEXT);
    `)
    const queries: string[] = []
    const db = drizzle({ client, relations, logger: { logQuery: (query) => queries.push(query) } })
    const service = new DrizzleQueryService<typeof users.$inferSelect>({
      db,
      table: users,
      relationsKey: 'users',
      relations
    })
    const todosHelper = new DrizzleQueryService<typeof todoItems.$inferSelect>({
      db,
      table: todoItems,
      relationsKey: 'todoItems'
    })

    const [ada, grace] = await service.createMany([{ name: 'Ada' }, { name: 'Grace' }])
    await todosHelper.createMany([
      { title: 'Ada - one', userId: ada.id },
      { title: 'Ada - two', userId: ada.id },
      { title: 'Ada - three', userId: ada.id },
      { title: 'Grace - one', userId: grace.id }
    ])

    queries.length = 0
    const map = await service.countRelations(TodoItemDto, 'todoItems', [ada, grace], {
      title: { like: '%Ada%' }
    })
    expect(map.get(ada)).toBe(3)
    expect(map.get(grace)).toBe(0)
    const countedQuery = queries.find((query) => /count/i.test(query))
    expect(countedQuery).toBeDefined()
    expect(countedQuery).toMatch(/group by/i)
  })

  it('aggregateRelations aggregates relations for a single DTO', async () => {
    const [ada] = await usersService.query({ filter: { name: { eq: 'Ada' } } })
    const result = await usersService.aggregateRelations(
      TodoItemDto,
      'todoItems',
      ada,
      {},
      { count: [{ field: 'id', args: {} }] }
    )
    expect(result).toEqual([{ count: { id: 3 } }])
  })

  it('aggregateRelations returns a Map of aggregates for an array of DTOs', async () => {
    const all = await usersService.query({ filter: {}, sorting: [{ field: 'id', direction: SortDirection.ASC }] })
    const map = (await usersService.aggregateRelations(
      TodoItemDto,
      'todoItems',
      all,
      {},
      {
        count: [{ field: 'id', args: {} }]
      }
    )) as Map<{ id: number; name: string }, { count: { id: number } }[]>
    expect(map.get(all[0])).toEqual([{ count: { id: 3 } }])
    expect(map.get(all[1])).toEqual([{ count: { id: 1 } }])
  })
})

describe('DrizzleQueryService - relation mutations', () => {
  const tags = sqliteTable('tags', {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull()
  })

  const usersTags = sqliteTable(
    'users_tags',
    {
      userId: integer('user_id')
        .notNull()
        .references(() => users.id),
      tagId: integer('tag_id')
        .notNull()
        .references(() => tags.id)
    },
    (t) => [primaryKey({ columns: [t.userId, t.tagId] })]
  )

  const allRelations = defineRelations({ users, todoItems, tags, usersTags }, (r) => ({
    users: {
      todoItems: r.many.todoItems(),
      tags: r.many.tags({ from: r.users.id.through(r.usersTags.userId), to: r.tags.id.through(r.usersTags.tagId) })
    },
    todoItems: { user: r.one.users({ from: r.todoItems.userId, to: r.users.id }) },
    tags: { users: r.many.users({ from: r.tags.id.through(r.usersTags.tagId), to: r.users.id.through(r.usersTags.userId) }) }
  }))

  class TagDto {
    name!: string
  }

  let usersService: DrizzleQueryService<{ id: number; name: string }>
  let todosService: DrizzleQueryService<{ id: number; title: string; userId: number | null }>
  let tagsService: DrizzleQueryService<{ id: number; name: string }>
  let db: unknown

  const findUser = async (title: string): Promise<{ id: number; name: string } | undefined> => {
    const [user] = await usersService.query({ filter: { name: { eq: title } } })
    return user
  }

  const todoTitlesOf = async (user: { id: number; name: string }): Promise<(string | undefined)[]> => {
    const todos = await usersService.queryRelations(TodoItemDto, 'todoItems', user, {
      filter: {},
      sorting: [{ field: 'id', direction: SortDirection.ASC }]
    })
    return todos.map((t) => t.title)
  }

  beforeEach(async () => {
    const client = new Database(':memory:')
    client.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
      CREATE TABLE todo_items (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, user_id INTEGER REFERENCES users(id), due_at TEXT);
      CREATE TABLE tags (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
      CREATE TABLE users_tags (user_id INTEGER NOT NULL REFERENCES users(id), tag_id INTEGER NOT NULL REFERENCES tags(id), PRIMARY KEY (user_id, tag_id));
    `)
    db = drizzle({ client, relations: allRelations })
    usersService = new DrizzleQueryService<{ id: number; name: string }>({
      db,
      table: users,
      relationsKey: 'users',
      relations: allRelations
    })
    todosService = new DrizzleQueryService<{ id: number; title: string; userId: number | null }>({
      db,
      table: todoItems,
      relationsKey: 'todoItems',
      relations: allRelations
    })
    tagsService = new DrizzleQueryService<{ id: number; name: string }>({
      db,
      table: tags,
      relationsKey: 'tags',
      relations: allRelations
    })

    await usersService.createMany([{ name: 'Ada' }, { name: 'Grace' }])
    await todosService.createMany([
      { title: 'Ada - one', userId: 1 },
      { title: 'Ada - two', userId: 1 },
      { title: 'Grace - one', userId: 2 }
    ])
    await tagsService.createMany([{ name: 'red' }, { name: 'blue' }])
  })

  describe('one-to-many (fk on the target table)', () => {
    it('addRelations assigns existing relations to the entity', async () => {
      const grace = await findUser('Grace')
      const unassigned = await todosService.createOne({ title: 'floating', userId: null })

      await usersService.addRelations('todoItems', grace!.id, [unassigned.id])

      expect(await todoTitlesOf(grace!)).toEqual(['Grace - one', 'floating'])
    })

    it('addRelations throws when a relation id does not exist', async () => {
      const ada = await findUser('Ada')
      await expect(usersService.addRelations('todoItems', ada!.id, [999])).rejects.toThrow(/Unable to find all todoItems/)
    })

    it('addRelations applies the relation filter', async () => {
      const ada = await findUser('Ada')
      const floating = await todosService.createOne({ title: 'floating', userId: null })

      await expect(
        usersService.addRelations('todoItems', ada!.id, [floating.id], {
          relationFilter: { title: { eq: 'not this one' } }
        })
      ).rejects.toThrow(/Unable to find all todoItems/)
    })

    it('addRelations accepts a relation filter with a nested relation', async () => {
      const ada = await findUser('Ada')
      const grace = await findUser('Grace')
      const [adaTodo] = await todosService.query({ filter: { title: { eq: 'Ada - one' } } })

      await usersService.addRelations('todoItems', grace!.id, [adaTodo.id], {
        relationFilter: { user: { name: { eq: 'Ada' } } }
      })
      expect(await todoTitlesOf(grace!)).toEqual(['Ada - one', 'Grace - one'])
      expect(await todoTitlesOf(ada!)).toEqual(['Ada - two'])
    })

    it('addRelations rejects a nested relation filter that excludes the record', async () => {
      const ada = await findUser('Ada')
      const [adaTodo] = await todosService.query({ filter: { title: { eq: 'Ada - one' } } })

      await expect(
        usersService.addRelations('todoItems', ada!.id, [adaTodo.id], {
          relationFilter: { user: { name: { eq: 'Grace' } } }
        })
      ).rejects.toThrow(/Unable to find all todoItems/)
    })

    it('setRelations replaces the existing relations', async () => {
      const ada = await findUser('Ada')
      const grace = await findUser('Grace')
      const [graceTodo] = await todosService.query({ filter: { title: { eq: 'Grace - one' } } })

      await usersService.setRelations('todoItems', ada!.id, [graceTodo.id])

      expect(await todoTitlesOf(ada!)).toEqual(['Grace - one'])
      expect(await todoTitlesOf(grace!)).toEqual([])
    })

    it('setRelations with an empty array removes all relations', async () => {
      const ada = await findUser('Ada')

      await usersService.setRelations('todoItems', ada!.id, [])

      expect(await todoTitlesOf(ada!)).toEqual([])
    })

    it('setRelation points a single relation at the entity', async () => {
      const ada = await findUser('Ada')
      const floating = await todosService.createOne({ title: 'floating', userId: null })

      await usersService.setRelation('todoItems', ada!.id, floating.id)

      expect(await todoTitlesOf(ada!)).toEqual(['Ada - one', 'Ada - two', 'floating'])
    })

    it('removeRelations clears the relations of the entity', async () => {
      const ada = await findUser('Ada')
      const todos = await todosService.query({ filter: { title: { like: 'Ada%' } } })

      await usersService.removeRelations(
        'todoItems',
        ada!.id,
        todos.map((t) => t.id)
      )

      expect(await todoTitlesOf(ada!)).toEqual([])
    })

    it('removeRelations leaves children of another parent untouched', async () => {
      const ada = await findUser('Ada')
      const grace = await findUser('Grace')
      const [graceTodo] = await todosService.query({ filter: { title: { eq: 'Grace - one' } } })

      await usersService.removeRelations('todoItems', ada!.id, [graceTodo.id])

      expect(await todoTitlesOf(grace!)).toEqual(['Grace - one'])
      expect(await todoTitlesOf(ada!)).toEqual(['Ada - one', 'Ada - two'])
    })

    it('removeRelation clears a single relation', async () => {
      const ada = await findUser('Ada')
      const [first] = await todosService.query({ filter: { title: { eq: 'Ada - one' } } })

      await usersService.removeRelation('todoItems', ada!.id, first.id)

      expect(await todoTitlesOf(ada!)).toEqual(['Ada - two'])
    })

    it('removeRelation throws when the relation id does not exist', async () => {
      const ada = await findUser('Ada')
      await expect(usersService.removeRelation('todoItems', ada!.id, 999)).rejects.toThrow(/Unable to find all todoItems/)
    })
  })

  describe('belongs-to (fk on the own table)', () => {
    it('setRelation sets the related record', async () => {
      const floating = await todosService.createOne({ title: 'floating', userId: null })

      await todosService.setRelation('user', floating.id, 2)

      const user = await todosService.findRelation(UserDto, 'user', floating)
      expect(user?.name).toBe('Grace')
    })

    it('removeRelation clears the related record', async () => {
      const [adaTodo] = await todosService.query({ filter: { title: { eq: 'Ada - one' } } })

      await todosService.removeRelation('user', adaTodo.id, 1)

      const user = await todosService.findRelation(UserDto, 'user', adaTodo)
      expect(user).toBeUndefined()
    })

    it('addRelations with an empty array keeps the relation', async () => {
      const [adaTodo] = await todosService.query({ filter: { title: { eq: 'Ada - one' } } })

      await todosService.addRelations('user', adaTodo.id, [])

      const user = await todosService.findRelation(UserDto, 'user', adaTodo)
      expect(user?.name).toBe('Ada')
    })

    it('removeRelations with an empty array keeps the relation', async () => {
      const [adaTodo] = await todosService.query({ filter: { title: { eq: 'Ada - one' } } })

      await todosService.removeRelations('user', adaTodo.id, [])

      const user = await todosService.findRelation(UserDto, 'user', adaTodo)
      expect(user?.name).toBe('Ada')
    })
  })

  describe('many-to-many (junction table)', () => {
    const tagNamesOf = async (user: { id: number; name: string }): Promise<string[]> => {
      const tagsOfUser = await usersService.queryRelations(TagDto, 'tags', user, {
        filter: {},
        sorting: [{ field: 'id', direction: SortDirection.ASC }]
      })
      return tagsOfUser.map((t) => t.name)
    }

    it('addRelations inserts the junction rows without duplicating existing ones', async () => {
      const ada = await findUser('Ada')

      await usersService.addRelations('tags', ada!.id, [1, 2])
      await usersService.addRelations('tags', ada!.id, [2])

      expect(await tagNamesOf(ada!)).toEqual(['red', 'blue'])
    })

    it('addRelations throws when a relation id does not exist', async () => {
      const ada = await findUser('Ada')
      await expect(usersService.addRelations('tags', ada!.id, [999])).rejects.toThrow(/Unable to find all tags/)
    })

    it('setRelations replaces the junction rows', async () => {
      const ada = await findUser('Ada')

      await usersService.addRelations('tags', ada!.id, [1])
      await usersService.setRelations('tags', ada!.id, [2])

      expect(await tagNamesOf(ada!)).toEqual(['blue'])
    })

    it('setRelations with an empty array removes all junction rows', async () => {
      const ada = await findUser('Ada')

      await usersService.addRelations('tags', ada!.id, [1, 2])
      await usersService.setRelations('tags', ada!.id, [])

      expect(await tagNamesOf(ada!)).toEqual([])
    })

    it('removeRelations deletes the junction rows', async () => {
      const ada = await findUser('Ada')

      await usersService.addRelations('tags', ada!.id, [1, 2])
      await usersService.removeRelations('tags', ada!.id, [1])

      expect(await tagNamesOf(ada!)).toEqual(['blue'])
    })

    it('rejects composite junction keys', async () => {
      const compositeRelations = defineRelations({ users, todoItems, tags, usersTags }, (r) => ({
        users: {
          tags: r.many.tags({
            from: [r.users.id.through(r.usersTags.userId)],
            to: [r.tags.id.through(r.usersTags.tagId), r.tags.id.through(r.usersTags.tagId)]
          })
        },
        tags: {
          users: r.many.users({
            from: [r.tags.id.through(r.usersTags.tagId)],
            to: [r.users.id.through(r.usersTags.userId), r.users.id.through(r.usersTags.userId)]
          })
        }
      }))
      const service = new DrizzleQueryService<{ id: number; name: string }>({
        db,
        table: users,
        relationsKey: 'users',
        relations: compositeRelations
      })

      await expect(service.addRelations('tags', 1, [1])).rejects.toThrow(/composite/)
    })
  })

  describe('relation filters', () => {
    it('filters by a belongs-to relation', async () => {
      const rows = await todosService.query({ filter: { user: { name: { eq: 'Grace' } } } })
      expect(rows.map((t) => t.title)).toEqual(['Grace - one'])
    })

    it('filters by a one-to-many relation', async () => {
      const rows = await usersService.query({
        filter: { todoItems: { title: { like: '%Ada%' } } },
        sorting: [{ field: 'id', direction: SortDirection.ASC }]
      })
      expect(rows.map((u) => u.name)).toEqual(['Ada'])
    })

    it('filters by a junction relation', async () => {
      const ada = await findUser('Ada')
      await usersService.addRelations('tags', ada!.id, [1])

      const rows = await usersService.query({ filter: { tags: { name: { eq: 'red' } } } })
      expect(rows.map((u) => u.name)).toEqual(['Ada'])
    })

    it('filters relation reads through a nested relation', async () => {
      const all = await usersService.query({ filter: {}, sorting: [{ field: 'id', direction: SortDirection.ASC }] })
      const map = await usersService.queryRelations(TodoItemDto, 'todoItems', all, {
        // nested relation filters come from the graphql layer, which builds them from the generated filter classes
        filter: { user: { name: { eq: 'Ada' } } } as unknown as Filter<TodoItemDto>
      })
      expect(map.get(all[0])).toHaveLength(2)
      expect(map.get(all[1])).toEqual([])
    })

    it('filters through two relation levels', async () => {
      const rows = await usersService.query({
        filter: { todoItems: { user: { name: { eq: 'Ada' } } } },
        sorting: [{ field: 'id', direction: SortDirection.ASC }]
      })
      expect(rows.map((u) => u.name)).toEqual(['Ada'])
    })

    it('filters through two levels ending in a one-to-many relation', async () => {
      const rows = await todosService.query({
        filter: { user: { todoItems: { title: { eq: 'Ada - one' } } } },
        sorting: [{ field: 'id', direction: SortDirection.ASC }]
      })
      expect(rows.map((t) => t.title)).toEqual(['Ada - one', 'Ada - two'])
    })

    it('filters through two levels ending in a junction relation', async () => {
      const ada = await findUser('Ada')
      const grace = await findUser('Grace')
      await usersService.addRelations('tags', ada!.id, [1])
      await usersService.addRelations('tags', grace!.id, [1, 2])

      const rows = await tagsService.query({
        filter: { users: { todoItems: { title: { eq: 'Grace - one' } } } },
        sorting: [{ field: 'id', direction: SortDirection.ASC }]
      })
      // 'Grace - one' belongs to user 2: both tags count Grace among their users.
      // the ids are chosen so the tag pk (1, 2) never equals the user fk (2) — a wrong correlation shows.
      expect(rows.map((t) => t.name)).toEqual(['red', 'blue'])
    })

    it('filters a junction relation read through a nested relation', async () => {
      const [ada, grace] = await usersService.query({ filter: {}, sorting: [{ field: 'id', direction: SortDirection.ASC }] })
      await usersService.addRelations('tags', ada.id, [1])
      await usersService.addRelations('tags', grace.id, [1, 2])

      const map = await usersService.queryRelations(TagDto, 'tags', [ada, grace], {
        filter: { users: { name: { eq: 'Ada' } } } as unknown as Filter<TagDto>
      })
      // both read tag 'red' (linked to Ada); grace's tag 'blue' (only linked to Grace) is filtered out
      expect(map.get(ada)!.map((t) => t.name)).toEqual(['red'])
      expect(map.get(grace)!.map((t) => t.name)).toEqual(['red'])
    })

    it('counts relations with a nested relation filter', async () => {
      const all = await usersService.query({ filter: {}, sorting: [{ field: 'id', direction: SortDirection.ASC }] })
      const map = await usersService.countRelations(TodoItemDto, 'todoItems', all, {
        user: { name: { eq: 'Ada' } }
      } as unknown as Filter<TodoItemDto>)
      expect(map.get(all[0])).toBe(2)
      expect(map.get(all[1])).toBe(0)
    })
  })

  describe('getById options', () => {
    it('getById applies the filter option', async () => {
      const ada = await findUser('Ada')

      await expect(usersService.getById(ada!.id, { filter: { name: { eq: 'Grace' } } })).rejects.toThrow(
        /Record with id 1 not found/
      )
    })
  })
})

describe('DrizzleQueryService - setRelations with a NOT NULL foreign key', () => {
  const subTasks = sqliteTable('sub_tasks', {
    id: integer('id').primaryKey({ autoIncrement: true }),
    title: text('title').notNull(),
    todoItemId: integer('todo_item_id')
      .notNull()
      .references(() => todoItems.id)
  })

  const subTaskRelations = defineRelations({ todoItems, subTasks }, (r) => ({
    todoItems: { subTasks: r.many.subTasks() },
    subTasks: { todoItem: r.one.todoItems({ from: r.subTasks.todoItemId, to: r.todoItems.id }) }
  }))

  let todosService: DrizzleQueryService<{ id: number; title: string; userId: number | null }>
  let subTasksService: DrizzleQueryService<{ id: number; title: string; todoItemId: number }>

  beforeEach(() => {
    const client = new Database(':memory:')
    client.exec(`
      CREATE TABLE todo_items (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, user_id INTEGER, due_at TEXT);
      CREATE TABLE sub_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, todo_item_id INTEGER NOT NULL REFERENCES todo_items(id));
    `)
    const db = drizzle({ client, relations: subTaskRelations })
    todosService = new DrizzleQueryService<{ id: number; title: string }>({
      db,
      table: todoItems,
      relationsKey: 'todoItems',
      relations: subTaskRelations
    })
    subTasksService = new DrizzleQueryService<{ id: number; title: string; todoItemId: number }>({
      db,
      table: subTasks,
      relationsKey: 'subTasks',
      relations: subTaskRelations
    })
  })

  it('rejects instead of partially applying when children must be detached', async () => {
    const todo1 = await todosService.createOne({ title: 'todo 1' })
    const todo2 = await todosService.createOne({ title: 'todo 2' })
    await subTasksService.createOne({ title: 's1', todoItemId: todo1.id })
    const s2 = await subTasksService.createOne({ title: 's2', todoItemId: todo2.id })

    await expect(todosService.setRelations('subTasks', todo1.id, [s2.id])).rejects.toThrow(/NOT NULL/)

    // nothing moved: the reassignment must not survive the rejected replacement
    const rows = await subTasksService.query({ sorting: [{ field: 'id', direction: SortDirection.ASC }] })
    expect(rows.map((r) => r.todoItemId)).toEqual([todo1.id, todo2.id])
  })

  it('succeeds when the new list keeps every current child', async () => {
    const todo1 = await todosService.createOne({ title: 'todo 1' })
    const s1 = await subTasksService.createOne({ title: 's1', todoItemId: todo1.id })

    await todosService.setRelations('subTasks', todo1.id, [s1.id])

    const [after] = await subTasksService.query({})
    expect(after.todoItemId).toBe(todo1.id)
  })
})

describe('DrizzleQueryService - belongs-to counts and aggregates', () => {
  type TodoRow = { id: number; title: string; userId: number | null }

  let todosService: DrizzleQueryService<{ id: number; title: string; userId: number | null }>
  let fallbackTodosService: DrizzleQueryService<{ id: number; title: string; userId: number | null }>

  beforeEach(async () => {
    const client = new Database(':memory:')
    client.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
      CREATE TABLE todo_items (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, user_id INTEGER REFERENCES users(id), due_at TEXT);
    `)
    const db = drizzle({ client, relations })
    const usersService = new DrizzleQueryService<typeof users.$inferSelect>({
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
    // the fallback path: same db, no `relations` option, counts load rows through the relational query API
    fallbackTodosService = new DrizzleQueryService<typeof todoItems.$inferSelect>({
      db,
      table: todoItems,
      relationsKey: 'todoItems'
    })

    await usersService.createMany([{ name: 'Ada' }, { name: 'Grace' }])
    await todosService.createMany([
      { title: 'Ada - one', userId: 1 },
      { title: 'Ada - two', userId: 1 },
      { title: 'Grace - one', userId: 2 }
    ])
  })

  const todosById = async (): Promise<[TodoRow, TodoRow, TodoRow]> => {
    const rows = await todosService.query({ sorting: [{ field: 'id', direction: SortDirection.ASC }] })
    return rows as [TodoRow, TodoRow, TodoRow]
  }

  it('countRelations keys belongs-to counts by the foreign key, not the primary key', async () => {
    const [todo1, , todo3] = await todosById()
    // todo 1 -> user 1, todo 3 -> user 2: primary keys and foreign keys disagree on purpose
    expect(await todosService.countRelations(UserDto, 'user', todo3, {})).toBe(1)
    const map = await todosService.countRelations(UserDto, 'user', [todo1, todo3], {})
    expect(map.get(todo1)).toBe(1)
    expect(map.get(todo3)).toBe(1)
  })

  it('countRelations returns 0 for a null foreign key', async () => {
    const floating = await todosService.createOne({ title: 'floating', userId: null })
    expect(await todosService.countRelations(UserDto, 'user', floating, {})).toBe(0)
  })

  it('aggregateRelations aggregates belongs-to relations per foreign key', async () => {
    const [todo1, , todo3] = await todosById()
    const map = (await todosService.aggregateRelations(
      UserDto,
      'user',
      [todo1, todo3],
      {},
      {
        count: [{ field: 'id', args: {} }]
      }
    )) as Map<TodoRow, { count: { id: number } }[]>
    expect(map.get(todo1)).toEqual([{ count: { id: 1 } }])
    expect(map.get(todo3)).toEqual([{ count: { id: 1 } }])
  })

  it('countRelations falls back to load-and-count for belongs-to arrays without the relations option', async () => {
    // the fallback service has no `relations` option: counts come from the relational query API rows
    const [todo1, , todo3] = await todosById()
    const map = await fallbackTodosService.countRelations(UserDto, 'user', [todo1, todo3], {})
    expect(map.get(todo1)).toBe(1)
    expect(map.get(todo3)).toBe(1)
  })
})
