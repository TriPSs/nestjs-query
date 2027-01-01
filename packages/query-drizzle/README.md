# @ptc-org/nestjs-query-drizzle

Drizzle ORM adapter for `@ptc-org/nestjs-query-core`.

This package is an alpha. It provides a `DrizzleQueryService` that implements
the core `QueryService` contract on top of a Drizzle database instance and table.

```ts
import { DrizzleQueryService } from '@ptc-org/nestjs-query-drizzle'

const service = new DrizzleQueryService({ db, table: users, relations, relationsKey: 'users' })
```

The database instance is the one you create with `drizzle()` (or receive from
`@nestjs/drizzle` via `@InjectDrizzle()`). Pass `relationsKey` when you want to use
the relational query API for reading relations; the value is the key of the table in
your `defineRelations()` schema. Pass the same `relations` object to enable SQL
`COUNT` in `countRelations` (otherwise it loads the related rows and counts them).

- Supported: CRUD, basic filters (including case-insensitive `iLike` on Postgres), sorting
  with `SortNulls`, offset paging, read relations, counts, and aggregates (`aggregate` and
  `aggregateRelations`: count/sum/avg/min/max with `groupBy`, including date-part grouping).
  `aggregateRelations` requires the `relations` schema (FK-based relations only; junction
  tables and composite foreign keys are rejected explicitly).
- Supported: relation mutations (`addRelations`, `setRelations`, `setRelation`,
  `removeRelations`, `removeRelation`) for FK-based relations (one-to-many and
  belongs-to) and junction-table (many-to-many) relations, declared with
  `defineRelations()` (junction relations use the `from`/`to` + `.through()` syntax).
  Relations are verified by primary key (optionally scoped by `relationFilter`) before
  any write; junction inserts ignore existing pairs, which requires a unique constraint
  on the junction pair (a composite primary key — the standard junction table shape).
- Supported: relation filters — a filter key that names a relation (fk, belongs-to or
  junction) is applied as an `IN (SELECT ...)` subquery on reads, recursively. On relation
  reads the nested filter goes through the relational query API; on counts and aggregates
  it is applied as a SQL subquery. This is what backs the GraphQL
  `@FilterableRelation`/`@FilterableCursorConnection` filters.
- Not supported: entity writes on MySQL (`createOne`/`createMany`/`updateOne`/`updateMany`/`deleteOne`/`deleteMany`
  throw an explicit error — drizzle's mysql builder has no `.returning()`; reads and relation mutations work), soft
  delete (`useSoftDelete` rejects instead of deleting records permanently), `countRelations`/`aggregateRelations` on
  junction tables, composite foreign keys.

The Postgres test suite (`__tests__/drizzle-query.pg.spec.ts`) reuses the postgres
service from `examples/docker-compose.yml` (port 5436) and skips automatically when no
postgres is reachable. Override the URL with `DRIZZLE_PG_URL`.
