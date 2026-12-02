# Drizzle ORM support — feasibility design

Date: 2026-11-22
Status: POC validated (45 tests green: lint, test, build via isox — 41 on SQLite, 4 on Postgres 14); audited 2026-12-01, see POC audit
Worktree: `.worktrees/feat-drizzle-orm` (branch `feat/drizzle-orm-support`, based on `feat/nestjs-12-support`)

## Verdict

A `query-drizzle` adapter for `@ptc-org/nestjs-query-core` is feasible. The POC implements
CRUD, the full filter surface (18 operators, nested `and`/`or`) and read relations
(`findRelation`, `queryRelations`, `countRelations`) against SQLite in memory, on top of
Drizzle 1.0.0-rc.5. It ships as `packages/query-drizzle` (~600 lines of src, ~700 of tests).

## Architecture of the POC

- `DrizzleQueryService<DTO, C, U> extends NoOpQueryService` — only implements what it
  supports; everything else (relation mutations, aggregates) rejects with
  `NotImplementedException` for free from the NoOp base.
- Constructed with `{ db, table, relationsKey?, relations? }`:
  - `db`: any drizzle instance (deliberate `any` boundary — drizzle generics are
    dialect-specific). Works with the db from `@nestjs/drizzle` `@InjectDrizzle()`.
  - `table`: the drizzle table object. No `forFeature()`, no decorators, no entity
    metadata: primary key is auto-detected via `getTableColumns(table)`.
  - `relationsKey`: the key of the table in the `defineRelations()` schema, required only
    for relation reads through the relational query API (`db.query.<key>`).
  - `relations`: the object returned by `defineRelations()`; when provided,
    `countRelations` issues a grouped SQL `COUNT` derived from the relation's
    `sourceColumns`/`targetColumns`/`targetTable` instead of loading rows. Junction-table
    (many-to-many) relations and composite foreign keys are rejected explicitly.
- Two filter mappers:
  - `Filter<DTO>` → SQL expressions (drizzle `eq/gt/like/...`) for the main table CRUD.
  - `Filter<DTO>` → RQB v2 object filter for relation reads (see findings).

## Findings that shape the design

1. **`drizzle()` positional API silently breaks with rc.5.** Passing a `Database`
   instance positionally (`drizzle(client)`) is destructured as a config object, so
   drizzle builds a *new* client — with `:memory:` that means an empty database and
   `no such table` errors. The supported call is `drizzle({ client, relations })`.
   Document this in the package README and docs.
2. **The `rc` dist-tag points to a version that is not published** (`1.0.0-rc.6`); the
   newest published release is `1.0.0-rc.5-ab785fc` (rc.5 published 3× with hashes).
   Pin exact versions in devDependencies; keep the peer range loose (`^1.0.0-rc.5`).
3. **RQB v2 `where` rejects SQL and callbacks in practice** (runtime error
   `Unknown relational filter field: "decoder"` — the parser walks the SQL object).
   Object filters are the only supported form. Grouping keys are **uppercase**
   `AND` / `OR` / `NOT` (Prisma-style), plus a `RAW` escape hatch.
4. **No `between` operator at field level in RQB v2 object filters**; compose it:
   `between: [a, b]` → `{ AND: [{ gte: a }, { lte: b }] }`,
   `notBetween` → `{ OR: [{ lt: a }, { gt: b }] }`.
5. **SQL NULL semantics for negated operators**: `neq`, `notIn`, `notBetween` exclude
   rows where the column is NULL (`NULL != x` is NULL). This matches the TypeORM
   adapter; tests encode it explicitly. `is: null` / `isNot: null` map to
   `IS NULL` / `IS NOT NULL` (RQB: `{ isNull: true }` / `{ isNotNull: true }`).
6. **No cross-dialect `ILIKE`**: mapped to `LIKE` for both builders. `LIKE` is already
   ASCII case-insensitive on SQLite and MySQL; a Postgres build needs a per-dialect
   `lower()` mapping (see `shortcut` comments in `drizzle-query.service.ts`).
7. **Relation reads are cheap to implement** (the `defineRelations()` object is reused
   as-is through `db.query`). `countRelations` uses a grouped SQL `COUNT` when the
   relations schema is passed to the service, and falls back to load-and-count
   otherwise (see `shortcut` comment in `drizzle-query.service.ts`).
8. **`@nestjs/drizzle` integration is trivial**: the adapter takes the injected db; no
   connection management, no module wiring needed.
9. **Postgres confirmed**: the same filter builders and RQB v2 object filters work
   unchanged on Postgres 14 (test suite `drizzle-query.pg.spec.ts`, reusing the
   `examples/docker-compose.yml` postgres service on port 5436, override with
   `DRIZZLE_PG_URL`; the spec skips when no postgres is reachable). `iLike` remains the
   one dialect-sensitive operator (LIKE on PG is case-sensitive; per-dialect upgrade
   tracked for phase 2).

## Not implemented (by design)

- ~~`addRelations`, `setRelations`, `setRelation`, `removeRelations`, `removeRelation`~~
  — implemented in phase 3 (see the phase table).
- `countRelations`/`aggregateRelations` on junction tables: still rejected explicitly
  (the grouped SQL needs the junction join; phase 3 covered mutations only).
- `updateMany`: part of the `QueryService` contract and exposed by the GraphQL CRUD
  resolver; not implemented in the POC (see audit below).
- `aggregate` / `aggregateRelations`: SQL `count/sum/avg/min/max` + `groupBy` are
  available in drizzle; straightforward but out of POC scope.
- Soft delete / `withDeleted`, `SortNulls` in ORDER BY, cursor paging: later phases.

## POC audit (2026-12-01, code review)

Gaps found outside the planned phases:

1. **`updateMany` is missing and unlisted** — the NoOp base rejects it, so the GraphQL
   `updateMany` mutation fails at runtime with `NotImplementedException`. Smallest fix:
   `db.update(table).set(update).where(buildWhere(filter)).returning(pk)` →
   `{ updatedCount: rows.length }`.
2. **Plain `Error` instead of `NotFoundException`** in `getById`, `updateOne`, `deleteOne`
   (`drizzle-query.service.ts:103,155,163`): a missing id surfaces as a GraphQL 500 instead
   of a 404. The TypeORM adapter throws `NotFoundException`
   (`query-typeorm/src/services/typeorm-query.service.ts:187`).
3. **Composite primary keys are silently unsupported**: `pk` picks the first `primary`
   column, and `pkName` non-null-asserts the same lookup — a table without a detectable PK
   fails with an opaque `TypeError`. Throw an explicit error instead.

Also: the Postgres suite (`drizzle-query.pg.spec.ts`) uses `describe.skipIf(!pgAvailable)`,
and `test.yml` provides no postgres service — the 4 PG tests always skip in CI, so CI is
green without proving anything on Postgres.

## Phasing (full adapter, estimated from the TypeORM adapter's ~2.7k src / ~4.3k test)

| Phase | Content | Notes |
| --- | --- | --- |
| 1 — POC (done) | CRUD, filters, read relations, SQL COUNT counts, Postgres suite | this branch |
| 1.5 (done) | Audit fixes: `updateMany`, `NotFoundException` on getById/updateOne/deleteOne, composite-PK guard | small, do before any release |
| 2 (done) | Aggregates (`aggregate`/`aggregateRelations`) + SortNulls + per-dialect ILIKE; cursor paging needs nothing at service level (core `Paging` is limit/offset, cursors live in query-graphql) | mechanical |
| 3 (done) | Relation mutations (`addRelations`/`setRelations`/`setRelation`/`removeRelations`/`removeRelation`) for FK relations (one-to-many + belongs-to) and junction tables; relation ids verified (with `relationFilter`) before any write; junction adds never duplicate; `getById`/`findById` now apply the `filter` option. No transaction around multi-statement `setRelations`: statements run add-first/remove-after so a crash keeps data, never loses it (drizzle transactions are sync-only on better-sqlite3) | rc.5 junction syntax discovered: `r.many.tags({ from: r.users.id.through(r.usersTags.userId), to: r.tags.id.through(r.usersTags.tagId) })`; the junction columns come back in `relation.through.source/target[0]._` |
| 4 (done) | e2e example (`examples/drizzle/`, Postgres + docker-compose): todo-item + sub-task (one-to-many FK), 17 tests over GraphQL (CRUD, filters, cursor paging, sorting, aggregates with groupBy, relation reads, relation aggregates, 404). Runs via `yarn isox e2e examples` | copies the typeorm/sequelize patterns; tags (many-to-many) intentionally left out until phase 3 — relation mutations don't exist yet and junction aggregates are rejected, so the example only exposes the 100 %-supported surface. Once phase 3 lands, evolve the example with a `tags` junction relation (read + write) like the typeorm/sequelize examples |
| 5 (done) | Docs: `docs/persistence/drizzle/getting-started.mdx` + `docs.json` + install section; example evolved with tags (junction read + mutations `addTagsToTodoItem`/`setTagsOnTodoItem`/`removeTagsFromTodoItem`, 22 e2e tests green on Postgres); package README | publish alpha pending confirmation |

## Risks

- **Drizzle v1 is release-candidate**: the RQB v2 object-filter rules (uppercase
  grouping keys, no SQL in `where`) are recent and may still move. Phasing keeps the
  blast radius small; the POC pins rc.5 to make drift visible.
- **`any` boundary**: the db handle is intentionally loose. Fine for the POC; if the
  package grows, consider a minimal structural interface per dialect instead.
- **Dialect coverage**: unit tests run on SQLite only; the e2e example (phase 4) proves
  Postgres for real (reads, writes, aggregates, relations). MySQL remains untested.
- **API ergonomics** (`relationsKey`/`relations`, no module/`forFeature()`): deliberate POC
  simplification; decide whether to add a `DrizzleModule.forFeature()` before release.

## Future consolidation (before 1.0)

Deliberate simplifications to revisit once the adapter stabilizes, in rough priority order:

1. **rc.5 internals** — `relationInfo` reads private shapes (`relation.through.source[0]._`,
   `columnType` prefixes for dialect detection). Re-verify on every drizzle rc bump; wrap
   the reads in one place so drift is a one-file fix.
2. **Transactions** — `setRelations` runs add-first/remove-after instead of a transaction
   (see the `shortcut:` comment in `drizzle-query.service.ts`). Wrap when drizzle supports
   async transactions on all drivers.
3. **Junction inserts** — two conflict paths (`onConflictDoNothing` vs mysql `ignore`);
   collapse to one if drizzle unifies the insert API.
4. **`any` boundary** — replace with a minimal structural interface per dialect (see Risks).
5. **API ergonomics** — decide on `DrizzleModule.forFeature()` (see Risks).
6. **Junction counts/aggregates** — `countRelations`/`aggregateRelations` still reject
   junction tables; add the grouped SQL join when needed.
7. **MySQL write path** — `createOne`/`createMany`/`updateOne`/`updateMany`/`deleteOne`/
   `deleteMany` use drizzle `.returning()`, which does not exist on the mysql builder:
   the adapter is SQLite + Postgres only today (MySQL is untested end to end).
