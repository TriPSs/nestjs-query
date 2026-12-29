// Manual benchmark for updateMany/deleteMany with relation filters (issue #582).
// CI skips it; run manually with:
//   cd packages/query-typeorm && RUN_BENCH=1 npx vitest run __tests__/benchmarks/bulk-relation-ops.bench.spec.ts
// Sizes default to 10000; override with BENCH_SIZES="10000,50000".
// The entities use a literal `id` primary key so both the pre-fix (giant IN list)
// and post-fix (subquery) implementations are able to run and be compared.
import { Filter } from '@ptc-org/nestjs-query-core'
import { performance } from 'node:perf_hooks'
import { Column, DataSource, Entity, JoinColumn, Logger, ManyToOne, PrimaryGeneratedColumn, Repository } from 'typeorm'

import { TypeOrmQueryService } from '../../src'

@Entity()
class BenchRelation {
  @PrimaryGeneratedColumn()
  id!: number

  @Column({ name: 'string_type' })
  stringType!: string
}

@Entity()
class BenchEntity {
  @PrimaryGeneratedColumn()
  id!: number

  @Column({ name: 'string_type' })
  stringType!: string

  @ManyToOne(() => BenchRelation, { nullable: false })
  @JoinColumn({ name: 'bench_relation_id' })
  benchRelation!: BenchRelation
}

class BenchEntityService extends TypeOrmQueryService<BenchEntity> {
  constructor(repo: Repository<BenchEntity>) {
    super(repo)
  }
}

interface CapturedQuery {
  query: string
  parameters: unknown[]
}

function createLogger(queries: CapturedQuery[]): Logger {
  return {
    logQuery: (query: string, parameters?: unknown[]): void => {
      queries.push({ query, parameters: parameters ?? [] })
    },
    logQueryError: (): void => undefined,
    logQuerySlow: (): void => undefined,
    logSchemaBuild: (): void => undefined,
    logMigration: (): void => undefined,
    log: (): void => undefined
  }
}

async function setup(size: number): Promise<{ dataSource: DataSource; service: BenchEntityService; queries: CapturedQuery[] }> {
  const queries: CapturedQuery[] = []
  const dataSource = new DataSource({
    type: 'better-sqlite3',
    database: ':memory:',
    entities: [BenchEntity, BenchRelation],
    synchronize: true,
    logging: ['query'],
    logger: createLogger(queries)
  })
  await dataSource.initialize()

  const relation = await dataSource.getRepository(BenchRelation).save({ stringType: 'match' })
  const entities = Array.from({ length: size }, (_, i) => ({
    stringType: `foo${i}`,
    benchRelation: relation
  }))
  for (let i = 0; i < entities.length; i += 5000) {
    await dataSource.getRepository(BenchEntity).insert(entities.slice(i, i + 5000))
  }

  return { dataSource, service: new BenchEntityService(dataSource.getRepository(BenchEntity)), queries }
}

interface BenchRow {
  op: string
  ms: number | string
  affected: number | string
  maxParams: number | string
  heapDeltaMB: number | string
}

async function runOp(op: string, run: () => Promise<unknown>, queries: CapturedQuery[]): Promise<BenchRow> {
  queries.length = 0
  const heapBefore = process.memoryUsage().heapUsed
  const start = performance.now()
  let affected: number | string = '-'
  try {
    const result = await run()
    affected =
      (result as { updatedCount?: number; deletedCount?: number }).updatedCount ??
      (result as { deletedCount?: number }).deletedCount ??
      '-'
    const maxParams = queries.reduce((max, q) => Math.max(max, q.parameters.length), 0)
    return {
      op,
      ms: +(performance.now() - start).toFixed(1),
      affected,
      maxParams,
      heapDeltaMB: +((process.memoryUsage().heapUsed - heapBefore) / 1024 / 1024).toFixed(1)
    }
  } catch (error) {
    return {
      op,
      ms: +(performance.now() - start).toFixed(1),
      affected: `error: ${(error as Error).message.slice(0, 60)}`,
      maxParams: '-',
      heapDeltaMB: '-'
    }
  } finally {
    queries.length = 0
  }
}

describe.skipIf(!process.env.RUN_BENCH)('benchmark: bulk ops with relation filters', (): void => {
  const sizes = (process.env.BENCH_SIZES ?? '10000').split(',').map((size) => Number(size.trim()))

  it.each(sizes.map((size) => [size]))(
    'size %i',
    async (size: number): Promise<void> => {
      const { dataSource, service, queries } = await setup(size)
      try {
        const filter = { benchRelation: { stringType: { eq: 'match' } } } as Filter<BenchEntity>
        const rows: BenchRow[] = []
        rows.push(await runOp(`updateMany(${size})`, () => service.updateMany({ stringType: 'bulk-updated' }, filter), queries))
        rows.push(await runOp(`deleteMany(${size})`, () => service.deleteMany(filter), queries))
        console.table(rows)
      } finally {
        await dataSource.destroy()
      }
    },
    120_000
  )
})
