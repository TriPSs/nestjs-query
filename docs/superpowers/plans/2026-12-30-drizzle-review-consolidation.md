# Drizzle adapter review consolidation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the 10 heydeer review findings on PR #578 (`packages/query-drizzle`) and pin each fixed behavior with a test, so every finding can be closed with evidence.

**Architecture:** All findings live in one service file (`drizzle-query.service.ts`) and its specs. Tasks are ordered by severity; each is test-first (TDD), independently committable, and touches one behavior. Dialect-specific fixes (Postgres, MySQL) go in the pg spec or use the existing mysql-fixture pattern — no live MySQL anywhere.

**Tech Stack:** TypeScript, drizzle-orm `1.0.0-rc.5-ab785fc` (pinned), vitest, better-sqlite3 (in-memory), node-postgres (pg spec), Yarn 4 + Isox.

**Spec:** `docs/superpowers/specs/2026-11-22-drizzle-orm-support-design.md` (this repo). External input: heydeer review on PR TriPSs/nestjs-query#578 — the 10 findings, by finding-id:
`c84adf9e` removeRelations cross-parent · `b431bcab` between shape · `dea60292` setRelations NOT NULL FK partial write · `6561b19f` belongs-to count/aggregate keys · `c9004d2c` recursive subquery pk · `89f20d23` assertRelationsExist schema key · `b01e69f6` pg date_trunc group by · `edf63f2a` iLike on relation reads · `8094e307` relation orderBy nulls · `5835aa38` MySQL NULLS FIRST/LAST.

## Global Constraints

- Work in the worktree `~/dev/perso/nestjs-query/.worktrees/feat-drizzle-orm`, branch `feat/drizzle-orm-support`.
- drizzle-orm stays pinned `1.0.0-rc.5-ab785fc`; peer range `^1.0.0-rc.5`. Do not bump.
- Style: no semicolons, no default exports; the `eslint-disable` boundary comment at the top of the service stays.
- Shortcut comments, when one remains, use the form `shortcut: <the limit>, <when to upgrade>`.
- No live MySQL in the test matrix: every MySQL-path fix must be testable with the existing `db: {} as DrizzleDatabase, table: mysqlTable(...)` fixture pattern.
- Postgres specs skip without a DB: bring up the postgres service from `examples/docker-compose.yml` (port 5436) or set `DRIZZLE_PG_URL`.
- Commits: Conventional Commits scoped `query-drizzle` (or `examples`/`docs`), e.g. `fix(query-drizzle): ...`.
- Validation per task: `yarn isox lint query-drizzle && yarn isox test query-drizzle`.

## Review Focus

Input classes the current tests miss — each is pinned by the task named:

1. Between filters in the public object shape `{ lower, upper }` (GraphQL sends objects; the current tests pass arrays and mask the crash) → Task 1 + Task 11.
2. Relation ids belonging to a different parent (`removeRelations` must not detach another parent's rows) → Task 2.
3. Replacing a one-to-many collection whose FK is NOT NULL (must reject cleanly, zero partial writes) → Task 3 + Task 11.
4. Two-level relation filters ending in a one-to-many or junction relation (each level must correlate on its own table's key) → Task 5.
5. Counts/aggregates on belongs-to relations where child PK ≠ FK value (must key results by the FK) → Task 4.

---

### Task 1: Read `between`/`notBetween` bounds from the core object shape

**Files:**
- Modify: `packages/query-drizzle/src/services/drizzle-query.service.ts` (`buildCondition` ~1137-1144, `buildRelationsCondition` ~999-1002)
- Test: `packages/query-drizzle/__tests__/drizzle-query.filters.spec.ts` (table rows at lines 43-44)

**Interfaces:**
- Consumes: `CommonFieldComparisonBetweenType` from `@ptc-org/nestjs-query-core` (`{ lower, upper }` — confirmed in `packages/core/src/interfaces/filter-field-comparison.interface.ts:39`).
- Produces: `buildCondition`/`buildRelationsCondition` accept the object shape only.

- [ ] **Step 1: Change the two filter-table rows to the public shape (failing test)**

In `drizzle-query.filters.spec.ts`, replace the two `it.each` rows:

```ts
['between', { age: { between: { lower: 37, upper: 44 } } }, []],
['notBetween', { age: { notBetween: { lower: 37, upper: 44 } } }, ['Ada Lovelace', 'Grace Hopper']], // SQL semantics: NULL is excluded
```

- [ ] **Step 2: Run to verify it fails**

Run: `yarn isox test query-drizzle`
Expected: the two `between` cases FAIL (`value.lower is undefined` / iteration TypeError).

- [ ] **Step 3: Destructure `{ lower, upper }` in both translators**

In `buildCondition` (SQL path):

```ts
case 'between': {
  const { lower, upper } = value as CommonFieldComparisonBetweenType<never>
  return between(column, lower as never, upper as never)
}
case 'notBetween': {
  const { lower, upper } = value as CommonFieldComparisonBetweenType<never>
  return notBetween(column, lower as never, upper as never)
}
```

In `buildRelationsCondition` (RQB v2 path), same destructuring: `between` → `{ AND: [{ gte: lower }, { lte: upper }] }`, `notBetween` → `{ OR: [{ lt: lower }, { gt: upper }] }`. Add `CommonFieldComparisonBetweenType` to the core type imports.

- [ ] **Step 4: Run tests, expect pass**

Run: `yarn isox test query-drizzle`

- [ ] **Step 5: Commit** — `fix(query-drizzle): read between bounds from the core object shape`

### Task 2: Scope `removeRelations` to the requested parent

**Files:**
- Modify: `packages/query-drizzle/src/services/drizzle-query.service.ts` (`removeRelations` fk branch, ~418-423)
- Test: `packages/query-drizzle/__tests__/drizzle-query.relations.spec.ts` (describe `one-to-many (fk on the target table)`)

**Interfaces:**
- Consumes: `plan.fkColumn` (the FK column on the target table) from `mutationPlan` — unchanged signature.
- Produces: `removeRelations` only nulls children currently pointing at `id` (matches the TypeORM adapter's entity-scoped `remove()`).

- [ ] **Step 1: Write the failing test** — in the `one-to-many` describe:

```ts
it('removeRelations leaves children of another parent untouched', async () => {
  const ada = await findUser('Ada')
  const grace = await findUser('Grace')
  const [graceTodo] = await todosService.query({ filter: { title: { eq: 'Grace - one' } } })

  await usersService.removeRelations('todoItems', ada!.id, [graceTodo.id])

  expect(await todoTitlesOf(grace!)).toEqual(['Grace - one'])
  expect(await todoTitlesOf(ada!)).toEqual(['Ada - one', 'Ada - two'])
})
```

- [ ] **Step 2: Run to verify it fails** — `yarn isox test query-drizzle` (Grace's todo is currently detached: `todoTitlesOf(grace)` returns `[]`).

- [ ] **Step 3: AND the parent into the fk-branch where clause** — in the `removeRelations` `else` branch (fk kind), replace `.where(inArray(this.tablePk(plan.table), relationIds as never))` with:

```ts
.where(and(eq(plan.fkColumn, id as never), inArray(this.tablePk(plan.table), [...new Set(relationIds)] as never)))
```

The junction branch is already parent-scoped (`sourceColumn = id`); the belongs-to branch updates the own row (`pk = id`) — no change there.

- [ ] **Step 4: Run tests, expect pass.**
- [ ] **Step 5: Commit** — `fix(query-drizzle): scope relation removal to the requested parent`

### Task 3: Reject `setRelations` replacements that would detach children of a NOT NULL FK

**Files:**
- Modify: `packages/query-drizzle/src/services/drizzle-query.service.ts` (`setRelations` fk branch, ~351-366)
- Test: `packages/query-drizzle/__tests__/drizzle-query.relations.spec.ts` (new describe block)

**Interfaces:**
- Consumes: `Column.notNull: boolean` (present in the pinned rc.5, `drizzle-orm/column.d.ts:13`).
- Produces: deterministic clear error before any write; statement order swapped so a constraint failure can never leave the reassignment applied.

- [ ] **Step 1: Write the failing tests** — new describe `setRelations with a NOT NULL foreign key` with its own schema (`todo_items` reused + `sub_tasks` with `todo_item_id INTEGER NOT NULL REFERENCES todo_items(id)`, relation `r.many.subTasks()` from `todoItems`):

```ts
it('rejects instead of partially applying when children must be detached', async () => {
  // seed: subtask s1 -> todo1, s2 -> todo2
  await expect(subTasksService.setRelations('todoItems', todo1.id, [s2.id])).rejects.toThrow(/NOT NULL/)
  // nothing moved:
  // s2 still points at todo2, s1 still points at todo1 (query both rows and assert their fk)
})

it('succeeds when the new list keeps every current child', async () => {
  await subTasksService.setRelations('todoItems', todo1.id, [s1.id]) // resolves, s1 keeps pointing at todo1
})
```

- [ ] **Step 2: Run to verify it fails** — `yarn isox test query-drizzle` (first test currently sees a partial write: the reassignment commits, then the nulling violates the constraint with a raw DB error).

- [ ] **Step 3: Guard + swap in the fk branch.** Before any statement, when the FK is NOT NULL, check for children that would need detaching and throw a clear error; then run the detach-first order:

```ts
} else {
  if (plan.fkColumn.notNull) {
    const toDetach = [eq(plan.fkColumn, id as never)]
    if (relationIds.length) {
      toDetach.push(notInArray(this.tablePk(plan.table), [...new Set(relationIds)] as never))
    }
    const blocked = await this.options.db.select({ id: this.tablePk(plan.table) }).from(plan.table).where(and(...toDetach))
    if (blocked.length) {
      throw new Error(`setRelations cannot detach ${blocked.length} ${relationName}: the foreign key is NOT NULL`)
    }
  }
  // null the omitted children FIRST: a constraint failure then happens before any reassignment
  const conditions = [eq(plan.fkColumn, id as never)]
  if (relationIds.length) {
    conditions.push(notInArray(this.tablePk(plan.table), [...new Set(relationIds)] as never))
  }
  await this.options.db.update(plan.table).set({ [plan.fkKey]: null }).where(and(...conditions))
  if (relationIds.length) {
    await this.options.db.update(plan.table).set({ [plan.fkKey]: id }).where(inArray(this.tablePk(plan.table), relationIds as never))
  }
}
```

- [ ] **Step 4: Run tests, expect pass.** Also re-run the whole suite: the existing nullable-FK `setRelations` tests (relations.spec `setRelations replaces the existing relations`) must stay green — the swap is behavior-neutral for nullable FKs.
- [ ] **Step 5: Commit** — `fix(query-drizzle): reject setRelations that would violate a NOT NULL foreign key`

### Task 4: Key belongs-to counts and aggregates by the foreign key

**Files:**
- Modify: `packages/query-drizzle/src/services/drizzle-query.service.ts` (`fkRelation` ~776-789, `sqlCountRelations` ~718-755, `aggregateRelations` ~665-715)
- Test: `packages/query-drizzle/__tests__/drizzle-query.relations.spec.ts` (new describe)

**Interfaces:**
- Produces: `fkRelation(relationName: string, method: string): { filterColumn: Column; targetTable: unknown; targetTableName?: string; sourceKey: string }` where, for a one-to-many, `filterColumn = relation.targetColumns[0]` and `sourceKey = this.pkName`; for a belongs-to, `filterColumn = this.tablePk(relation.targetTable)` and `sourceKey = this.columnKey(this.options.table, relation.sourceColumns[0])`. `sqlCountRelations` reuses `fkRelation` instead of its own copy of the junction/composite rejections (they are identical).

- [ ] **Step 1: Write the failing tests** — new describe `belongs-to counts and aggregates` (reuse the read-relations fixture: users Ada(1)/Grace(2), todos id1→u1, id2→u1, id3→u2):

```ts
it('countRelations keys belongs-to counts by the foreign key, not the primary key', async () => {
  const [todo1, todo3] = /* todos id 1 (user 1) and id 3 (user 2), ids chosen so pk ≠ fk */
  expect(await todosService.countRelations(UserDto, 'user', todo3, {})).toBe(1) // currently 0
  const map = await todosService.countRelations(UserDto, 'user', [todo1, todo3], {})
  expect(map.get(todo1)).toBe(1)
  expect(map.get(todo3)).toBe(1) // currently 0
})

it('countRelations returns 0 for a null foreign key', async () => {
  const floating = await todosService.createOne({ title: 'floating', userId: null })
  expect(await todosService.countRelations(UserDto, 'user', floating, {})).toBe(0)
})

it('aggregateRelations aggregates belongs-to relations per foreign key', async () => {
  const map = await todosService.aggregateRelations(UserDto, 'user', [todo1, todo3], {}, { count: [{ field: 'id', args: {} }] })
  expect(map.get(todo1)).toEqual([{ count: { id: 1 } }])
  expect(map.get(todo3)).toEqual([{ count: { id: 1 } }]) // currently []
})
```

- [ ] **Step 2: Run to verify it fails** — `yarn isox test query-drizzle`.
- [ ] **Step 3: Rework the two SQL paths on `(filterColumn, sourceKey)`.** In `aggregateRelations`: `ids = dto[sourceKey]` values, `inArray(filterColumn, ids)`, select/`groupBy` on `filterColumn`, result map keyed by `d[sourceKey]`. In `sqlCountRelations`: replace the body's resolution with `fkRelation(...)`, then `inArray(filterColumn, ids)` / select `{ key: filterColumn, value: count() }` / lookup `counts.get(dto[sourceKey])`. A null FK flows through `IN (…, NULL, …)` (matches nothing → 0) and the map lookup misses → 0; no special case needed.
- [ ] **Step 4: Run tests, expect pass** — including the existing one-to-many count/aggregate tests (they take the `many` branch of the new resolution).
- [ ] **Step 5: Commit** — `fix(query-drizzle): resolve belongs-to counts and aggregates through the foreign key`

### Task 5: Correlate recursive relation subqueries on the current table's key

**Files:**
- Modify: `packages/query-drizzle/src/services/drizzle-query.service.ts` (`buildWhere` ~1046-1058, `buildRelationFilterCondition` ~1072-1110; add a `pkFromColumns(columns: Columns): Column` helper)
- Test: `packages/query-drizzle/__tests__/drizzle-query.relations.spec.ts` (describe `relation filters`)

**Interfaces:**
- Produces: `buildRelationFilterCondition(field: string, filter: Filter<any>, schemaKey: string | undefined, columns: Columns): SQL | undefined` — `columns` is the current table's columns (already a `buildWhere` parameter). `pkFromColumns` mirrors `pkEntry`'s single-pk rejection for arbitrary column sets. At depth 0, `pkFromColumns(this.columns) === this.pk`, so root-level behavior is unchanged.

- [ ] **Step 1: Write the failing tests** — in `relation filters` (mutations fixture: todos 'Ada - one'(u1)/'Ada - two'(u1)/'Grace - one'(u2), junction ada=[red]):

```ts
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
    filter: { users: { todoItems: { title: { eq: 'Ada - one' } } } },
    sorting: [{ field: 'id', direction: SortDirection.ASC }]
  })
  // tag 'red' has Ada among its users; Ada owns 'Ada - one'. tag 'blue' only has Grace, who does not.
  expect(rows.map((t) => t.name)).toEqual(['red'])
})
```

- [ ] **Step 2: Run to verify it fails** — `yarn isox test query-drizzle` (today the inner condition references the root table's pk inside a subquery whose FROM is another table → SQL error).
- [ ] **Step 3: Thread the current columns through.** `buildWhere` passes its `columns` to `buildRelationFilterCondition`; in the junction and one-to-many branches, replace `inArray(this.pk, …)` with `inArray(this.pkFromColumns(columns), …)`. The belongs-to branch already uses `relation.sourceColumns[0]` — leave it.
- [ ] **Step 4: Run tests, expect pass** — including the existing `filters through two relation levels` test (belongs-to ending, unchanged behavior).
- [ ] **Step 5: Commit** — `fix(query-drizzle): correlate nested relation filters on the current table key`

### Task 6: Pass the target schema key into mutation relation filters

**Files:**
- Modify: `packages/query-drizzle/src/services/drizzle-query.service.ts` (`RelationMutationPlan` variants ~85-96, `mutationPlan` ~437-490, `assertRelationsExist` ~511-532)
- Test: `packages/query-drizzle/__tests__/drizzle-query.relations.spec.ts` (describe `one-to-many`)

**Interfaces:**
- Produces: every `RelationMutationPlan` variant carries `targetTableName: string` (already present on the `relationInfo` shape at rc.5); `assertRelationsExist` calls `this.buildWhere(relationFilter, targetColumns, plan.targetTableName)`.

- [ ] **Step 1: Write the failing tests** — in the `one-to-many` describe:

```ts
it('addRelations accepts a relation filter with a nested relation', async () => {
  const grace = await findUser('Grace')
  const [graceTodo] = await todosService.query({ filter: { title: { eq: 'Grace - one' } } })

  await usersService.addRelations('todoItems', grace!.id, [graceTodo.id], {
    relationFilter: { user: { name: { eq: 'Grace' } } }
  })
  expect(await todoTitlesOf(grace!)).toEqual([])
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
```

- [ ] **Step 2: Run to verify it fails** — `yarn isox test query-drizzle` (today: `Unknown filter field: user`).
- [ ] **Step 3: Add `targetTableName` to the three plan variants** (from `relation.targetTableName` in `mutationPlan`) **and pass it in `assertRelationsExist`**. The count/aggregate paths already do this (service lines ~694, ~739).
- [ ] **Step 4: Run tests, expect pass.**
- [ ] **Step 5: Commit** — `fix(query-drizzle): resolve nested mutation relation filters against the target schema`

### Task 7: Inline the Postgres date-part literal in group-by

**Files:**
- Modify: `packages/query-drizzle/src/services/drizzle-query.service.ts` (`buildGroupByChunk` pg branch, ~842-845)
- Test: `packages/query-drizzle/__tests__/drizzle-query.pg.spec.ts`

**Interfaces:**
- Produces: identical SQL text for the SELECT and GROUP BY occurrences (`date_trunc('day', …)`), which Postgres requires to match.

- [ ] **Step 1: Add a `created_at` column to the pg fixture** — `timestamp` (nullable, `defaultNow()`) in the `drizzle_test_users` pgTable and the `CREATE TABLE`.
- [ ] **Step 2: Write the failing test** — in `drizzle-query.pg.spec.ts`:

```ts
it('groups aggregates by a date part on Postgres', async () => {
  await usersService.createMany([{ name: 'Ada', age: 36 }, { name: 'Grace', age: 45 }])
  const result = await usersService.aggregate(
    {},
    { count: [{ field: 'id', args: {} }], groupBy: [{ field: 'createdAt', args: { by: GroupBy.DAY } }] }
  )
  expect(result).toHaveLength(1)
  expect(String(result[0].groupBy?.createdAt)).toMatch(/^\d{4}-\d{2}-\d{2}/)
})
```

Import `GroupBy` from `@ptc-org/nestjs-query-core`.
- [ ] **Step 3: Run against Postgres to verify it fails** — bring up the docker-compose postgres (port 5436), then `yarn isox test query-drizzle`. Expected: the aggregate query fails with a Postgres "must appear in the GROUP BY" error.
- [ ] **Step 4: Inline the literal** (safe: `part` comes from the fixed `{ DAY, WEEK, MONTH, YEAR }` map):

```ts
return sql`date_trunc(${sql.raw(`'${part}'`)}, ${column})`
```

SQLite and MySQL branches stay as-is (they already inline literals or SQLite does not validate group-by expressions).
- [ ] **Step 5: Run tests, expect pass** (SQLite suite unaffected; pg spec green).
- [ ] **Step 6: Commit** — `fix(query-drizzle): inline the postgres date-part literal in group by`

### Task 8: Case-insensitive match on Postgres relation reads

**Files:**
- Modify: `packages/query-drizzle/src/services/drizzle-query.service.ts` (`buildRelationsCondition` ~1007-1012)
- Test: `packages/query-drizzle/__tests__/drizzle-query.pg.spec.ts`

**Interfaces:**
- Consumes: rc.5 RQB v2 operator registry exports `ilike`/`notIlike` keys (verified in `node_modules/drizzle-orm/_relations.d.ts:74,86`).
- Produces: `iLike`/`notILike` map to `{ ilike }`/`{ notIlike }` on Postgres, keep `{ like }`/`{ notLike }` elsewhere (SQLite has no ILIKE keyword; MySQL LIKE is already case-insensitive). The `shortcut:` comment at these lines is removed.

- [ ] **Step 1: Write the failing test** — in `drizzle-query.pg.spec.ts`:

```ts
it('matches iLike case-insensitively on relation reads on Postgres', async () => {
  const [ada] = await usersService.query({ filter: { name: { eq: 'Ada Lovelace' } } })
  await todosService.createMany([{ title: 'Ada - Analytic Engine', userId: ada.id }])
  const todos = await usersService.queryRelations(TodoItemDto, 'todoItems', ada, { filter: { title: { iLike: 'ada%' } } })
  expect(todos).toHaveLength(1) // currently 0: 'like' is case-sensitive on Postgres
})
```

- [ ] **Step 2: Run against Postgres to verify it fails.**
- [ ] **Step 3: Dialect-aware mapping** (mirrors `buildCondition`'s existing pg switch):

```ts
case 'iLike':
  return this.dialect === 'pg' ? { ilike: value } : { like: value }
case 'notILike':
  return this.dialect === 'pg' ? { notIlike: value } : { notLike: value }
```

- [ ] **Step 4: Run tests, expect pass** (pg spec; SQLite suite untouched).
- [ ] **Step 5: Commit** — `fix(query-drizzle): use ILIKE for relation reads on Postgres`

### Task 9: Honor `SortNulls` on relation reads

**Files:**
- Modify: `packages/query-drizzle/src/services/drizzle-query.service.ts` (`buildRelationsOrderBy` ~1018-1023)
- Test: `packages/query-drizzle/__tests__/drizzle-query.relations.spec.ts` (read-relations describe)

**Interfaces:**
- Consumes: rc.5 `relationsOrderToSQL` accepts a function form `(fields, ops) => SQL[]` with `ops = { sql, asc, desc }` (verified in `node_modules/drizzle-orm/relations.js`).
- Produces: `buildRelationsOrderBy(sorting)` returns the plain object form when no `nulls` are requested (unchanged, proven path) and the function form otherwise. **Fallback rule:** if the function form is not honored through `with` configs at runtime (test fails with an unrelated error), do NOT force it — revert this task to documenting the limitation in `docs/persistence/drizzle/getting-started.mdx` with a `shortcut:` comment, and reply to the bot instead.

- [ ] **Step 1: Extend the read-relations fixture** — add nullable `dueAt` (`due_at TEXT`) to `todo_items` (table def + CREATE TABLE); seed `'Ada - notes'` with `dueAt: '2026-01-02'`, leave `'Ada - zzz'` null.
- [ ] **Step 2: Write the failing test**:

```ts
it('queryRelations honors SortNulls on relations', async () => {
  const [ada] = await usersService.query({ filter: { name: { eq: 'Ada' } } })
  const last = await usersService.queryRelations(TodoItemDto, 'todoItems', ada, {
    sorting: [{ field: 'dueAt', direction: SortDirection.ASC, nulls: SortNulls.NULLS_LAST }]
  })
  expect(last.map((t) => t.title)).toEqual(['Ada - notes', 'Ada - zzz']) // currently ['Ada - zzz', 'Ada - notes']
  const first = await usersService.queryRelations(TodoItemDto, 'todoItems', ada, {
    sorting: [{ field: 'dueAt', direction: SortDirection.ASC, nulls: SortNulls.NULLS_FIRST }]
  })
  expect(first.map((t) => t.title)).toEqual(['Ada - zzz', 'Ada - notes'])
})
```

Import `SortNulls` from core.
- [ ] **Step 3: Run to verify it fails.**
- [ ] **Step 4: Emit the function form when nulls are requested:**

```ts
if (sorting.some((s) => s.nulls)) {
  return (fields: Record<string, Column>, ops: { sql: typeof sql; asc: typeof asc; desc: typeof desc }) =>
    sorting.map((s) => {
      const order = s.direction === SortDirection.DESC ? ops.desc(fields[s.field as string]) : ops.asc(fields[s.field as string])
      return s.nulls ? ops.sql`${order} ${ops.sql.raw(s.nulls)}` : order
    })
}
```

(Update the return type of `buildRelationsOrderBy` accordingly.)
- [ ] **Step 5: Run tests, expect pass** — or apply the documented fallback (see Interfaces).
- [ ] **Step 6: Commit** — `fix(query-drizzle): honor SortNulls on relation reads`

### Task 10: Reject `SortNulls` on MySQL reads with an explicit error

**Files:**
- Modify: `packages/query-drizzle/src/services/drizzle-query.service.ts` (`buildOrderBy` ~1158-1168)
- Modify: `docs/persistence/drizzle/getting-started.mdx` (MySQL section)
- Test: `packages/query-drizzle/__tests__/drizzle-query.service.spec.ts` (in the CRUD describe, next to `rejects writes on mysql`)

**Interfaces:**
- Consumes: the existing mysql fixture pattern (`db: {} as DrizzleDatabase, table: mysqlTable(...)` — the dialect guard fires from column types before any query runs).

- [ ] **Step 1: Write the failing test:**

```ts
it('rejects SortNulls on mysql with an explicit error', async () => {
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
})
```

- [ ] **Step 2: Run to verify it fails** (today the raw `NULLS FIRST` is appended and would only explode at SQL time on a real MySQL).
- [ ] **Step 3: Guard in `buildOrderBy`** — at the top of the map callback: `if (s.nulls && this.dialect === 'mysql') throw new Error('SortNulls is not supported on MySQL yet')`. This matches the `assertWriteSupport` precedent.
- [ ] **Step 4: Run tests, expect pass; update the getting-started** MySQL note to mention explicit `SortNulls` rejection on reads.
- [ ] **Step 5: Commit** — `fix(query-drizzle): reject SortNulls on mysql reads with an explicit error`

### Task 11: Lock the public contract in the e2e example

**Files:**
- Modify: `examples/drizzle/e2e/todo-item.resolver.spec.ts` (+ `fixtures.ts`/`graphql-fragments.ts` only if a fragment is missing)

**Interfaces:**
- Consumes: the example's sub-task FK is NOT NULL (`examples/drizzle/src/sub-task/sub-task.table.ts`) and the GraphQL between input is the object shape (`{ lower, upper }` — fields exist in `examples/drizzle/schema.gql`).

- [ ] **Step 1: Add a between filter test** — mirror the existing filter query tests: query todo items with `filter: { priority: { between: { lower: X, upper: Y } } }` and assert the expected subset. This is the integration pin that the unit tests' array shape was masking.
- [ ] **Step 2: Add a NOT NULL setRelations test** — attempt the sub-task replacement mutation that Task 3 rejects (move a sub-task of todo B onto todo A while A already has sub-tasks); assert the response carries an error and todo B's sub-task is unchanged by a follow-up query.
- [ ] **Step 3: Run the e2e** — docker postgres up, then `yarn isox run examples:e2e`. Expected: 26 tests green.
- [ ] **Step 4: Commit** — `test(examples): pin between filters and NOT NULL setRelations on the drizzle e2e`

### Task 12: Full validation and PR close-out

- [ ] **Step 1: Full suite in the worktree** — `yarn isox lint query-drizzle && yarn isox test query-drizzle && yarn isox build query-drizzle`. Expected: lint clean, all unit + pg specs green (pg needs the docker-compose postgres on 5436), build OK.
- [ ] **Step 2: e2e** — `yarn isox run examples:e2e` green.
- [ ] **Step 3: Update the PR body** — add a short "review consolidation" note listing the 10 findings and the commit fixing each.
- [ ] **Step 4: Resolve the heydeer threads** — reply per thread with the fixing commit hash (user's call on tone; no gratitude formulas).
