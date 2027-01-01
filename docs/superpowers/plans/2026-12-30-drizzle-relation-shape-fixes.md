# Drizzle Relation Shape Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the two findings from the post-consolidation review of `d28158dcf`: the `queryRelations` fallback array branch returns a bare belongs-to object instead of `Relation[]`, and `findRelation` silently returns a many-side array cast as a single entity.

**Architecture:** Both fixes live in `packages/query-drizzle/src/services/drizzle-query.service.ts`. Task 1 reuses the existing `asRelatedRows` helper (same one-line fix as `countRelations`). Task 2 adds one small helper `singleRelatedRow` used by both branches of `findRelation`, throwing the house-style explicit error instead of returning wrong-typed data.

**Tech Stack:** TypeScript, drizzle-orm rc.5 relational query API, Vitest, Yarn/Isox.

**Spec:** Review findings recorded in the conversation (senior-dev review of commit `d28158dcf`, findings 1 and 2); context in `docs/superpowers/plans/2026-12-30-drizzle-review-consolidation.md` (already executed).

## Global Constraints

- Commands run from the worktree `/Users/zacharyvolpi/dev/perso/nestjs-query/.worktrees/feat-drizzle-orm`, branch `feat/drizzle-orm-support`.
- Test/lint via Isox: `yarn isox test query-drizzle`, `yarn isox lint query-drizzle`.
- Code style: no semicolons, no default exports; Prettier/ESLint enforce.
- TDD mandatory: every fix ships a test that failed first (watch the RED).
- Conventional Commits, e.g. `fix(query-drizzle): ...`.

## Review Focus

- A belongs-to relation read through `queryRelations` with an **array** of parents on the fallback path (no `relations` option): a reasonable person expects `Map<DTO, Relation[]>` with one-element arrays, not bare objects. → Task 1 test.
- A many-side relation passed to `findRelation` for a **single** entity: expect an explicit error naming `queryRelations`, not an array masquerading as an entity. → Task 2 test.
- A many-side relation passed to `findRelation` for an **array** of entities: same explicit error per entry. → Task 2 test.
- A belongs-to/one-to-one relation with **no related row** through the new `findRelation` guard must still return `undefined` (not throw). → regression-pinned by existing tests (`findRelation returns undefined…`, relations.spec ~line 396); run the full suite to confirm.

---

### Task 1: Normalize belongs-to rows in the `queryRelations` fallback array branch

**Files:**
- Modify: `packages/query-drizzle/src/services/drizzle-query.service.ts` (`queryRelations`, array branch ~line 644-648)
- Test: `packages/query-drizzle/__tests__/drizzle-query.relations.spec.ts` (describe `DrizzleQueryService - read relations` — its `todosService` is built without the `relations` option, i.e. already the fallback path)

**Interfaces:**
- Consumes: private helper `asRelatedRows<Relation extends object>(value: unknown): Relation[]` (already exists, ~line 1096 — returns `[]` for null/undefined, wraps a single object in an array, passes arrays through).
- Produces: `queryRelations(RelationClass, relationName, entities: DTO[], query, opts?)` now honors its declared `Map<DTO, Relation[]>` contract on the fallback path.

- [ ] **Step 1: Write the failing test** — add after `'queryRelations returns a Map for an array of DTOs'`:

```ts
it('queryRelations returns single rows for a belongs-to array on the fallback path', async () => {
  const todos = await todosService.query({ filter: { title: { like: 'Ada%' } } })
  const map = await todosService.queryRelations(UserDto, 'user', todos, {})
  expect(map.get(todos[0])).toEqual([{ id: todos[0].userId, name: 'Ada' }])
})
```

(The object-vs-array assertion is the discriminator: with the bug the map value is the bare `{ id, name }` object, not an array.)

- [ ] **Step 2: Run test to verify it fails**

Run: `yarn isox test query-drizzle`
Expected: FAIL — `expected { id: …, name: 'Ada' } to deeply equal [ { id: …, name: 'Ada' } ]`

- [ ] **Step 3: Implement** — in the `queryRelations` array branch, replace

```ts
(dto, (byPk.get((dto as Record<string, unknown>)[this.pkName]) as Relation[] | undefined) ?? [])
```

with the same normalization `countRelations` uses:

```ts
this.asRelatedRows<Relation>(byPk.get((dto as Record<string, unknown>)[this.pkName]))
```

- [ ] **Step 4: Run test to verify it passes**

Run: `yarn isox test query-drizzle`
Expected: PASS — all tests green (baseline 105).

- [ ] **Step 5: Commit**

```bash
git add packages/query-drizzle/src/services/drizzle-query.service.ts packages/query-drizzle/__tests__/drizzle-query.relations.spec.ts
git commit -m "fix(query-drizzle): normalize belongs-to rows in the queryRelations fallback"
```

---

### Task 2: Reject many-side relations in `findRelation` with an explicit error

**Files:**
- Modify: `packages/query-drizzle/src/services/drizzle-query.service.ts` (`findRelation` ~line 597-614: single branch `row?.[relationName]`, array branch `byPk.get(...)`; new private helper next to `asRelatedRows` ~line 1096)
- Test: `packages/query-drizzle/__tests__/drizzle-query.relations.spec.ts` (describe `DrizzleQueryService - read relations` — `usersService` has `relations`; `'todoItems'` is the one-to-many)

**Interfaces:**
- Consumes: nothing new; the RQB shape rule — one-to-many and junction relations come back as arrays, belongs-to/one-to-one as a single object or null.
- Produces: private `singleRelatedRow<Relation extends object>(value: unknown, relationName: string): Relation | undefined` — throws `Error` with message matching `/queryRelations/` when the value is an array, else returns `(value as Relation) ?? undefined`.

- [ ] **Step 1: Write the failing test** — add after the Task 1 test:

```ts
it('findRelation rejects a many-side relation with an explicit error', async () => {
  const [ada] = await usersService.query({ filter: { name: { eq: 'Ada' } } })
  await expect(usersService.findRelation(TodoItemDto, 'todoItems', ada)).rejects.toThrow(/queryRelations/)
  await expect(usersService.findRelation(TodoItemDto, 'todoItems', [ada])).rejects.toThrow(/queryRelations/)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `yarn isox test query-drizzle`
Expected: FAIL — currently resolves (no throw): the single branch returns the array cast as `TodoItemDto`, the array branch returns a Map whose values are arrays.

- [ ] **Step 3: Implement** — add the helper beside `asRelatedRows`:

```ts
private singleRelatedRow<Relation extends object>(value: unknown, relationName: string): Relation | undefined {
  if (Array.isArray(value)) {
    throw new Error(`findRelation expects a single-row relation; use queryRelations for "${relationName}"`)
  }
  return (value as Relation) ?? undefined
}
```

Then use it in both `findRelation` branches: single → `return this.singleRelatedRow<Relation>(row?.[relationName], relationName)`; array → `[dto, this.singleRelatedRow<Relation>(byPk.get(...), relationName)]` inside the `new Map(...)`.

- [ ] **Step 4: Run tests to verify they pass and nothing regressed**

Run: `yarn isox test query-drizzle`
Expected: PASS — all green; the pre-existing `findRelation` tests (belongs-to single, array Map, null-FK `undefined`) still pass.

- [ ] **Step 5: Lint and commit**

Run: `yarn isox lint query-drizzle` → exit 0 (run `yarn eslint <files> --fix` if prettier complains).

```bash
git add packages/query-drizzle/src/services/drizzle-query.service.ts packages/query-drizzle/__tests__/drizzle-query.relations.spec.ts
git commit -m "fix(query-drizzle): reject many-side relations in findRelation with an explicit error"
```

---

### Task 3: Validation and push

- [ ] **Step 1: Full package validation** — `yarn isox lint query-drizzle && yarn isox test query-drizzle && yarn isox build query-drizzle` → lint 0, all tests green, build OK.
- [ ] **Step 2: Push** — `git push fork feat/drizzle-orm-support`; PR #578 picks the commits up. Add one line to the PR body's consolidation note referencing the review pass (commits + what they fix).
