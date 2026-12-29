# PR #578 finalization plan (drizzle adapter)

Date: 2026-12-29
Status: executing
Branch: `feat/drizzle-orm-support` (rebased onto `master`, linearized from the PR head)
Worktree: `.worktrees/feat-drizzle-orm`

Deep review of the PR against master after the NestJS 12 merge (#551) and the
`enableAggregate` API removal (2dbe11efd) surfaced two blocking findings and a few
gaps. This plan records what is fixed before the PR leaves draft.

## Findings

1. **HIGH — authorizer filter ignored by `updateOne`/`deleteOne`.** The GraphQL resolvers
   pass the authorization filter as `opts.filter`
   (`packages/query-graphql/src/resolvers/update.resolver.ts:149`, `delete.resolver.ts:133`);
   the TypeORM adapter applies it via `getById(id, opts)`. `DrizzleQueryService` ignored it,
   so a `updateOneTodoItem`/`deleteOneTodoItem` mutation succeeded on records the
   authorization should exclude.
2. **HIGH — the e2e example uses the removed root `enableAggregate` option.** Master moved to
   `aggregate: { enabled: true }` (2dbe11efd). The example still passed the old option, so
   `todoItemAggregate` no longer existed in the runtime schema and the two aggregate e2e
   tests failed with 400 on both CI databases. The committed `schema.gql` predated the merge.
3. **MEDIUM — peer dependency on core pinned to `^11.1.0-alpha.1`** instead of the
   `workspace:^` convention used by the other adapters.
4. **MEDIUM — MySQL write path undocumented.** The write methods use drizzle `.returning()`,
   which the mysql builder does not have: writes crash with an opaque TypeError on MySQL.
   The design doc knew (consolidation #7) but the README and getting-started claimed full
   MySQL support.
5. **LOW — package metadata** pointed at `fullstackhouse/nestjs-query`; the typeorm adapter
   (the better model) points at `TriPSs/nestjs-query`.
6. **LOW — "proof of concept" wording** in the README and PR although all planned phases
   (1–5) are implemented, tested and documented.

## Fixes

- `updateOne`/`deleteOne` apply `opts.filter` (`and(eq(pk), filter)`, 404 when no row),
  with service-level tests for the filtered and the excluded case (TDD).
- The example module uses `aggregate: { enabled: true }`; the e2e run regenerates `schema.gql`.
- A mysql write guard throws an explicit error instead of a TypeError; unit-tested with a
  `mysqlTable` (dialect detection needs no connection).
- `useSoftDelete` is rejected with an explicit error instead of silently hard-deleting
  (found by the finalization review).
- Relation filters implemented (were the last undocumented parity gap): a filter key
  naming a relation filters parent rows with an `IN (SELECT ...)` subquery (fk,
  belongs-to and junction), recursively; nested relation filters on relation reads go
  through the RQB v2 schema key of the target table. Unit tests in the relations spec
  + 2 e2e tests mirroring the typeorm example.
- Peer dep on core → `workspace:^`; package URLs → TriPSs; README/getting-started document
  the MySQL write gap and drop the POC wording.
- PR body rewritten (it still described the POC phases that have since landed) and the PR
  marked ready for review.

## Verification

```sh
yarn isox lint query-drizzle
yarn isox test query-drizzle   # includes the Postgres suite while docker-compose is up
yarn isox build query-drizzle
yarn isox run examples:e2e     # drizzle e2e on postgres, regenerates examples/drizzle/schema.gql
```
