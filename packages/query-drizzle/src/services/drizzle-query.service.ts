import { BadRequestException, NotFoundException } from '@nestjs/common'
import {
  AggregateOptions,
  AggregateQuery,
  AggregateResponse,
  Class,
  CommonFieldComparisonBetweenType,
  DeepPartial,
  DeleteManyOptions,
  DeleteManyResponse,
  DeleteOneOptions,
  Filter,
  FindByIdOptions,
  FindRelationOptions,
  GetByIdOptions,
  GroupBy,
  ModifyRelationOptions,
  NoOpQueryService,
  Query,
  QueryRelationsOptions,
  SortDirection,
  SortField,
  UpdateManyResponse,
  UpdateOneOptions
} from '@ptc-org/nestjs-query-core'
import {
  and,
  asc,
  avg,
  between,
  type Column,
  count,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  ilike,
  inArray,
  isNull,
  like,
  lt,
  lte,
  max,
  min,
  ne,
  not,
  notBetween,
  notInArray,
  or,
  type SQL,
  sql,
  sum
} from 'drizzle-orm'

type Columns = Record<string, Column>

/* The service works on any drizzle dialect, whose query builders are typed per dialect.
 * The db handle is therefore deliberately loose (`any` boundary) and validated at runtime.
 * Unused options params implement the core QueryService contract and stay named like it. */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */

/**
 * Minimal structural view of a drizzle database instance.
 * The full generics of drizzle are dialect-specific; the service works on any of them.
 */
export type DrizzleDatabase = {
  select: (...args: unknown[]) => any
  insert: (table: unknown) => any
  update: (table: unknown) => any
  delete: (table: unknown) => any
  /** Present when the instance was created with the `relations` option (RQB v2). */
  query?: Record<string, any>
}

export interface DrizzleQueryServiceOptions {
  db: DrizzleDatabase
  table: unknown
  /** Key of the table in the schema passed to `defineRelations()`, required for relation reads. */
  relationsKey?: string
  /** The object returned by `defineRelations()`; enables SQL COUNT in `countRelations` instead of loading rows. */
  relations?: unknown
}

/** How relation mutations reach the database, resolved from the `defineRelations()` output. */
type RelationMutationPlan =
  | { kind: 'fk'; table: unknown; fkColumn: Column; fkKey: string; targetTable: unknown; targetTableName?: string }
  | { kind: 'one'; fkColumn: Column; fkKey: string; targetTable: unknown; targetTableName?: string }
  | {
      kind: 'junction'
      table: unknown
      sourceColumn: Column
      sourceKey: string
      targetColumn: Column
      targetKey: string
      targetTable: unknown
      targetTableName?: string
    }

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined
}

export class DrizzleQueryService<DTO extends object, C = DeepPartial<DTO>, U = DeepPartial<DTO>> extends NoOpQueryService<
  DTO,
  C,
  U
> {
  constructor(protected options: DrizzleQueryServiceOptions) {
    super()
  }

  private get columns(): Columns {
    return getTableColumns(this.options.table as never)
  }

  /** Dialect of the table, inferred from the drizzle column type prefix (e.g. `SQLiteInteger`, `PgInteger`). */
  private get dialect(): 'sqlite' | 'pg' | 'mysql' | 'unknown' {
    const sample = Object.values(this.columns)[0]?.columnType as string | undefined
    if (sample?.startsWith('SQLite')) return 'sqlite'
    if (sample?.startsWith('Pg')) return 'pg'
    if (sample?.startsWith('MySql')) return 'mysql'
    return 'unknown'
  }

  /** The single primary-key entry, or a clear error when the table has none or several. */
  private get pkEntry(): [string, Column] {
    const pks = Object.entries(this.columns).filter(([, column]) => column.primary)
    if (pks.length === 0) {
      throw new Error('Unable to detect a single primary key column of the table — composite primary keys are not supported')
    }
    if (pks.length > 1) {
      throw new Error('Composite primary keys are not supported')
    }
    return pks[0]
  }

  private get pk(): Column {
    return this.pkEntry[1]
  }

  /** The single primary-key column of a column set, or a clear error (same contract as `tablePk`). */
  private pkFromColumns(columns: Columns): Column {
    const pks = Object.values(columns).filter((column) => column.primary)
    if (pks.length !== 1) {
      throw new Error('Composite primary keys are not supported')
    }
    return pks[0]
  }

  private get pkName(): string {
    return this.pkEntry[0]
  }

  async findById(id: string | number, opts?: FindByIdOptions<DTO>): Promise<DTO | undefined> {
    const conditions = [eq(this.pk, id)]
    const filterCondition = this.buildWhere(opts?.filter)
    if (filterCondition) {
      conditions.push(filterCondition)
    }
    const rows = await this.options.db
      .select()
      .from(this.options.table)
      .where(and(...conditions))
    return (rows[0] as DTO) ?? undefined
  }

  async getById(id: string | number, opts?: GetByIdOptions<DTO>): Promise<DTO> {
    const row = await this.findById(id, opts)
    if (!row) {
      throw new NotFoundException(`Record with id ${id} not found`)
    }
    return row
  }

  async query(query: Query<DTO>): Promise<DTO[]> {
    let qb = this.options.db.select().from(this.options.table)
    const where = this.buildWhere(query.filter)
    if (where) {
      qb = qb.where(where)
    }
    const order = this.buildOrderBy(query.sorting)
    if (order.length) {
      qb = qb.orderBy(...order)
    }
    const { limit, offset } = query.paging ?? {}
    if (limit !== undefined) {
      qb = qb.limit(limit)
    }
    if (offset !== undefined) {
      qb = qb.offset(offset)
    }
    const rows = await qb
    return rows as DTO[]
  }

  async count(filter: Filter<DTO>): Promise<number> {
    let qb = this.options.db.select({ value: count() }).from(this.options.table)
    const where = this.buildWhere(filter)
    if (where) {
      qb = qb.where(where)
    }
    const rows = await qb
    return Number(rows[0]?.value ?? 0)
  }

  async aggregate(
    filter: Filter<DTO>,
    aggregate: AggregateQuery<DTO>,
    _opts?: AggregateOptions
  ): Promise<AggregateResponse<DTO>[]> {
    const selects = this.buildAggregateSelect(aggregate, this.columns)
    let qb = this.options.db.select(selects).from(this.options.table)
    const where = this.buildWhere(filter)
    if (where) {
      qb = qb.where(where)
    }
    const groupBy = this.buildGroupByChunks(aggregate, this.columns)
    if (groupBy.length) {
      qb = qb.groupBy(...groupBy)
    }
    const rows = (await qb) as Record<string, unknown>[]
    return rows.map((row) => this.convertAggregateRow(row, aggregate))
  }

  /** drizzle's mysql builders have no `.returning()`; writes are SQLite and Postgres only for now. */
  private assertWriteSupport(method: string): void {
    if (this.dialect === 'mysql') {
      throw new Error(`${method} is not supported on MySQL yet: drizzle's mysql builder has no .returning()`)
    }
  }

  async createOne(item: C): Promise<DTO> {
    this.assertWriteSupport('createOne')
    const rows = await this.options.db.insert(this.options.table).values(item).returning()
    return rows[0] as DTO
  }

  async createMany(items: C[]): Promise<DTO[]> {
    this.assertWriteSupport('createMany')
    if (!items.length) {
      return []
    }
    const rows = await this.options.db.insert(this.options.table).values(items).returning()
    return rows as DTO[]
  }

  async updateOne(id: string | number, update: U, opts?: UpdateOneOptions<DTO>): Promise<DTO> {
    this.assertWriteSupport('updateOne')
    const rows = await this.options.db
      .update(this.options.table)
      .set(update)
      .where(this.byIdCondition(id, opts?.filter))
      .returning()
    if (!rows.length) {
      throw new NotFoundException(`Unable to find record with id ${id}`)
    }
    return rows[0] as DTO
  }

  async updateMany(update: U, filter: Filter<DTO>): Promise<UpdateManyResponse> {
    this.assertWriteSupport('updateMany')
    let qb = this.options.db.update(this.options.table).set(update)
    const where = this.buildWhere(filter)
    if (where) {
      qb = qb.where(where)
    }
    const rows = await qb.returning({ id: this.pk })
    return { updatedCount: rows.length }
  }

  async deleteOne(id: number | string, opts?: DeleteOneOptions<DTO>): Promise<DTO> {
    this.assertWriteSupport('deleteOne')
    if (opts?.useSoftDelete) {
      throw new Error('Soft delete is not supported by the drizzle adapter yet')
    }
    const rows = await this.options.db.delete(this.options.table).where(this.byIdCondition(id, opts?.filter)).returning()
    if (!rows.length) {
      throw new NotFoundException(`Unable to find record with id ${id}`)
    }
    return rows[0] as DTO
  }

  /** The by-id condition, ANDed with the optional filter (the GraphQL resolvers pass the authorizer filter here). */
  private byIdCondition(id: string | number, filter: Filter<DTO> | undefined): SQL {
    const conditions = [eq(this.pk, id)]
    const filterCondition = this.buildWhere(filter)
    if (filterCondition) {
      conditions.push(filterCondition)
    }
    return and(...conditions) as SQL
  }

  async deleteMany(filter: Filter<DTO>, opts?: DeleteManyOptions<DTO>): Promise<DeleteManyResponse> {
    this.assertWriteSupport('deleteMany')
    if (opts?.useSoftDelete) {
      throw new Error('Soft delete is not supported by the drizzle adapter yet')
    }
    let qb = this.options.db.delete(this.options.table)
    const where = this.buildWhere(filter)
    if (where) {
      qb = qb.where(where)
    }
    const rows = await qb.returning({ id: this.pk })
    return { deletedCount: rows.length }
  }

  async addRelations<Relation>(
    relationName: string,
    id: string | number,
    relationIds: (string | number)[],
    opts?: ModifyRelationOptions<DTO, Relation>
  ): Promise<DTO> {
    const dto = await this.getById(id, opts)
    const plan = this.mutationPlan(relationName, 'addRelations')
    await this.assertRelationsExist(plan, relationName, relationIds, opts?.relationFilter, 'add to')
    if (plan.kind === 'junction') {
      await this.insertJunctionRows(plan, id, relationIds)
    } else if (plan.kind === 'one') {
      if (relationIds.length) {
        this.assertSingleRelationId(relationIds, 'addRelations')
        await this.options.db
          .update(this.options.table)
          .set({ [plan.fkKey]: relationIds[0] })
          .where(eq(this.pk, id))
      }
    } else {
      await this.options.db
        .update(plan.table)
        .set({ [plan.fkKey]: id })
        .where(inArray(this.tablePk(plan.table), relationIds as never))
    }
    return dto
  }

  async setRelations<Relation>(
    relationName: string,
    id: string | number,
    relationIds: (string | number)[],
    opts?: ModifyRelationOptions<DTO, Relation>
  ): Promise<DTO> {
    const dto = await this.getById(id, opts)
    const plan = this.mutationPlan(relationName, 'setRelations')
    if (relationIds.length) {
      await this.assertRelationsExist(plan, relationName, relationIds, opts?.relationFilter, 'set on')
    }
    if (plan.kind === 'junction') {
      // shortcut: no transaction — drizzle transactions are sync-only on better-sqlite3, so statements
      // run add-first/remove-after: a crash keeps relations, never loses them. Upgrade if drizzle unifies async tx.
      await this.insertJunctionRows(plan, id, relationIds)
      const conditions = [eq(plan.sourceColumn, id as never)]
      if (relationIds.length) {
        conditions.push(notInArray(plan.targetColumn, [...new Set(relationIds)] as never))
      }
      await this.options.db.delete(plan.table).where(and(...conditions))
    } else if (plan.kind === 'one') {
      this.assertSingleRelationId(relationIds, 'setRelations')
      await this.options.db
        .update(this.options.table)
        .set({ [plan.fkKey]: relationIds.length ? relationIds[0] : null })
        .where(eq(this.pk, id))
    } else {
      if (plan.fkColumn.notNull) {
        const toDetach = [eq(plan.fkColumn, id as never)]
        if (relationIds.length) {
          toDetach.push(notInArray(this.tablePk(plan.table), [...new Set(relationIds)] as never))
        }
        const blocked = await this.options.db
          .select({ id: this.tablePk(plan.table) })
          .from(plan.table)
          .where(and(...toDetach))
        if (blocked.length) {
          throw new Error(`setRelations cannot detach ${blocked.length} ${relationName}: the foreign key is NOT NULL`)
        }
      }
      // null the omitted children FIRST: a constraint failure then happens before any reassignment
      const conditions = [eq(plan.fkColumn, id as never)]
      if (relationIds.length) {
        conditions.push(notInArray(this.tablePk(plan.table), [...new Set(relationIds)] as never))
      }
      await this.options.db
        .update(plan.table)
        .set({ [plan.fkKey]: null })
        .where(and(...conditions))
      if (relationIds.length) {
        await this.options.db
          .update(plan.table)
          .set({ [plan.fkKey]: id })
          .where(inArray(this.tablePk(plan.table), relationIds as never))
      }
    }
    return dto
  }

  async setRelation<Relation>(
    relationName: string,
    id: string | number,
    relationId: string | number,
    opts?: ModifyRelationOptions<DTO, Relation>
  ): Promise<DTO> {
    const dto = await this.getById(id, opts)
    const plan = this.mutationPlan(relationName, 'setRelation')
    await this.assertRelationsExist(plan, relationName, [relationId], opts?.relationFilter, 'set on')
    if (plan.kind === 'junction') {
      await this.insertJunctionRows(plan, id, [relationId])
      await this.options.db
        .delete(plan.table)
        .where(and(eq(plan.sourceColumn, id as never), ne(plan.targetColumn, relationId as never)))
    } else if (plan.kind === 'one') {
      await this.options.db
        .update(this.options.table)
        .set({ [plan.fkKey]: relationId })
        .where(eq(this.pk, id))
    } else {
      await this.options.db
        .update(plan.table)
        .set({ [plan.fkKey]: id })
        .where(eq(this.tablePk(plan.table), relationId as never))
    }
    return dto
  }

  async removeRelations<Relation>(
    relationName: string,
    id: string | number,
    relationIds: (string | number)[],
    opts?: ModifyRelationOptions<DTO, Relation>
  ): Promise<DTO> {
    const dto = await this.getById(id, opts)
    const plan = this.mutationPlan(relationName, 'removeRelations')
    await this.assertRelationsExist(plan, relationName, relationIds, opts?.relationFilter, 'remove from')
    if (plan.kind === 'junction') {
      await this.options.db
        .delete(plan.table)
        .where(and(eq(plan.sourceColumn, id as never), inArray(plan.targetColumn, [...new Set(relationIds)] as never)))
    } else if (plan.kind === 'one') {
      if (relationIds.length) {
        await this.options.db
          .update(this.options.table)
          .set({ [plan.fkKey]: null })
          .where(eq(this.pk, id))
      }
    } else {
      await this.options.db
        .update(plan.table)
        .set({ [plan.fkKey]: null })
        .where(and(eq(plan.fkColumn, id as never), inArray(this.tablePk(plan.table), [...new Set(relationIds)] as never)))
    }
    return dto
  }

  async removeRelation<Relation>(
    relationName: string,
    id: string | number,
    relationId: string | number,
    opts?: ModifyRelationOptions<DTO, Relation>
  ): Promise<DTO> {
    return this.removeRelations(relationName, id, [relationId], opts)
  }

  /** Resolves how mutations reach the database for a relation, from the `defineRelations()` output. */
  private mutationPlan(relationName: string, method: string): RelationMutationPlan {
    const relation = this.relationInfo(this.options.relationsKey, relationName) as {
      relationType: string
      sourceColumns: Column[]
      targetColumns: Column[]
      targetTable: unknown
      targetTableName?: string
      through?: { source?: { _?: { column?: Column } }[]; target?: { _?: { column?: Column } }[] }
      throughTable?: unknown
    }
    if (!relation) {
      throw new Error('The relations schema is required: pass the defineRelations() output to the service')
    }
    if (relation.through || relation.throughTable) {
      const sourceColumn = relation.through?.source?.[0]?._?.column
      const targetColumn = relation.through?.target?.[0]?._?.column
      if (relation.through?.source?.length !== 1 || relation.through?.target?.length !== 1) {
        throw new Error(`${method} does not support composite junction keys yet`)
      }
      if (!relation.throughTable || !sourceColumn || !targetColumn) {
        throw new Error(`${method} could not resolve the junction table columns of the relation`)
      }
      return {
        kind: 'junction',
        table: relation.throughTable,
        sourceColumn,
        sourceKey: this.columnKey(relation.throughTable, sourceColumn),
        targetColumn,
        targetKey: this.columnKey(relation.throughTable, targetColumn),
        targetTable: relation.targetTable,
        targetTableName: relation.targetTableName
      }
    }
    if (relation.relationType === 'many') {
      if (relation.targetColumns.length !== 1) {
        throw new Error(`${method} does not support composite foreign keys yet`)
      }
      return {
        kind: 'fk',
        table: relation.targetTable,
        fkColumn: relation.targetColumns[0],
        fkKey: this.columnKey(relation.targetTable, relation.targetColumns[0]),
        targetTable: relation.targetTable,
        targetTableName: relation.targetTableName
      }
    }
    if (relation.sourceColumns.length !== 1) {
      throw new Error(`${method} does not support composite foreign keys yet`)
    }
    // belongs-to: the foreign key lives on the own table
    return {
      kind: 'one',
      fkColumn: relation.sourceColumns[0],
      fkKey: this.columnKey(this.options.table, relation.sourceColumns[0]),
      targetTable: relation.targetTable,
      targetTableName: relation.targetTableName
    }
  }

  /** The property key of a column on its table (`set()`/`values()` are keyed by property name). */
  private columnKey(table: unknown, column: Column): string {
    const entry = Object.entries(getTableColumns(table as never) as Columns).find(([, candidate]) => candidate === column)
    if (!entry) {
      throw new Error('Unable to find the relation column on its table')
    }
    return entry[0]
  }

  /** The single primary-key column of a table, or a clear error. */
  private tablePk(table: unknown): Column {
    const pks = Object.values(getTableColumns(table as never) as Columns).filter((column) => column.primary)
    if (pks.length !== 1) {
      throw new Error('Composite primary keys are not supported')
    }
    return pks[0]
  }

  /** Verifies every relation id exists on the related table, scoped by the optional relation filter. */
  private async assertRelationsExist(
    plan: RelationMutationPlan,
    relationName: string,
    relationIds: (string | number)[],
    relationFilter: Filter<any> | undefined,
    verb: string
  ): Promise<void> {
    const uniqueIds = [...new Set(relationIds)]
    const targetColumns = getTableColumns(plan.targetTable as never) as Columns
    const conditions = [inArray(this.tablePk(plan.targetTable), uniqueIds as never)]
    const filterCondition = this.buildWhere(relationFilter, targetColumns, plan.targetTableName)
    if (filterCondition) {
      conditions.push(filterCondition)
    }
    const rows = await this.options.db
      .select()
      .from(plan.targetTable)
      .where(and(...conditions))
    if (rows.length !== uniqueIds.length) {
      throw new Error(`Unable to find all ${relationName} to ${verb} ${this.options.relationsKey}`)
    }
  }

  /** Inserts the junction rows, ignoring pairs that already exist (safe under concurrency). */
  private async insertJunctionRows(
    plan: Extract<RelationMutationPlan, { kind: 'junction' }>,
    id: string | number,
    relationIds: (string | number)[]
  ): Promise<void> {
    const uniqueIds = [...new Set(relationIds)]
    if (!uniqueIds.length) {
      return
    }
    const values = uniqueIds.map((relationId) => ({ [plan.sourceKey]: id, [plan.targetKey]: relationId }))
    if (this.dialect === 'mysql') {
      await this.options.db.insert(plan.table).values(values).ignore()
      return
    }
    await this.options.db.insert(plan.table).values(values).onConflictDoNothing()
  }

  private assertSingleRelationId(relationIds: (string | number)[], method: string): void {
    if (relationIds.length > 1) {
      throw new Error(`${method} accepts a single relation id on a one relation`)
    }
  }

  async findRelation<Relation extends object>(
    RelationClass: Class<Relation>,
    relationName: string,
    entities: DTO,
    opts?: FindRelationOptions<Relation>
  ): Promise<Relation | undefined>
  async findRelation<Relation extends object>(
    RelationClass: Class<Relation>,
    relationName: string,
    entities: DTO[],
    opts?: FindRelationOptions<Relation>
  ): Promise<Map<DTO, Relation | undefined>>
  async findRelation<Relation extends object>(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _RelationClass: Class<Relation>,
    relationName: string,
    entities: DTO | DTO[],
    opts?: FindRelationOptions<Relation>
  ): Promise<Map<DTO, Relation | undefined> | Relation | undefined> {
    const config = this.relationsQueryConfig({ filter: opts?.filter }, this.relationsTargetKey(relationName))
    if (!Array.isArray(entities)) {
      const row = await this.fetchOwnRow(entities, relationName, config)
      return this.singleRelatedRow<Relation>(row?.[relationName], relationName)
    }
    const byPk = await this.relatedByPk(entities, relationName, config)
    return new Map(
      entities.map((dto) => [
        dto,
        this.singleRelatedRow<Relation>(byPk.get((dto as Record<string, unknown>)[this.pkName]), relationName)
      ])
    )
  }

  async queryRelations<Relation extends object>(
    RelationClass: Class<Relation>,
    relationName: string,
    entities: DTO,
    query: Query<Relation>,
    opts?: QueryRelationsOptions
  ): Promise<Relation[]>
  async queryRelations<Relation extends object>(
    RelationClass: Class<Relation>,
    relationName: string,
    entities: DTO[],
    query: Query<Relation>,
    opts?: QueryRelationsOptions
  ): Promise<Map<DTO, Relation[]>>
  async queryRelations<Relation extends object>(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _RelationClass: Class<Relation>,
    relationName: string,
    entities: DTO | DTO[],
    query: Query<Relation>,
    _opts?: QueryRelationsOptions
  ): Promise<Map<DTO, Relation[]> | Relation[]> {
    const config = this.relationsQueryConfig(query, this.relationsTargetKey(relationName))
    if (!Array.isArray(entities)) {
      const row = await this.fetchOwnRow(entities, relationName, config)
      return this.asRelatedRows<Relation>(row?.[relationName])
    }
    const byPk = await this.relatedByPk(entities, relationName, config)
    return new Map(
      entities.map((dto) => [dto, this.asRelatedRows<Relation>(byPk.get((dto as Record<string, unknown>)[this.pkName]))])
    )
  }

  async countRelations<Relation extends object>(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _RelationClass: Class<Relation>,
    relationName: string,
    entities: DTO,
    filter: Filter<Relation>,
    opts?: QueryRelationsOptions
  ): Promise<number>
  async countRelations<Relation extends object>(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _RelationClass: Class<Relation>,
    relationName: string,
    entities: DTO[],
    filter: Filter<Relation>,
    opts?: QueryRelationsOptions
  ): Promise<Map<DTO, number>>
  async countRelations<Relation extends object>(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _RelationClass: Class<Relation>,
    relationName: string,
    entities: DTO | DTO[],
    filter: Filter<Relation>,
    _opts?: QueryRelationsOptions
  ): Promise<Map<DTO, number> | number> {
    const sqlCounts = await this.sqlCountRelations(relationName, entities, filter)
    if (sqlCounts) {
      return sqlCounts
    }
    // fallback when no relations schema is provided: load the rows and count them
    const config = this.relationsQueryConfig({ filter }, this.relationsTargetKey(relationName))
    if (!Array.isArray(entities)) {
      const row = await this.fetchOwnRow(entities, relationName, config)
      return this.asRelatedRows<Relation>(row?.[relationName]).length
    }
    const byPk = await this.relatedByPk(entities, relationName, config)
    return new Map(
      entities.map((dto) => [
        dto,
        // a belongs-to RQB result is a single row, not an array: normalize before counting
        this.asRelatedRows<Relation>(byPk.get((dto as Record<string, unknown>)[this.pkName])).length
      ])
    )
  }

  /** Aggregates over the relation rows, grouped by the parent FK (plus the requested group-by fields). */
  async aggregateRelations<Relation extends object>(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _RelationClass: Class<Relation>,
    relationName: string,
    dto: DTO,
    filter: Filter<Relation>,
    aggregate: AggregateQuery<Relation>
  ): Promise<AggregateResponse<Relation>[]>
  async aggregateRelations<Relation extends object>(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _RelationClass: Class<Relation>,
    relationName: string,
    dtos: DTO[],
    filter: Filter<Relation>,
    aggregate: AggregateQuery<Relation>
  ): Promise<Map<DTO, AggregateResponse<Relation>[]>>
  async aggregateRelations<Relation extends object>(
    _RelationClass: Class<Relation>,
    relationName: string,
    dto: DTO | DTO[],
    filter: Filter<Relation>,
    aggregate: AggregateQuery<Relation>
  ): Promise<Map<DTO, AggregateResponse<Relation>[]> | AggregateResponse<Relation>[]> {
    const { filterColumn, targetTable, targetTableName, sourceKey } = this.fkRelation(relationName, 'aggregateRelations')
    const targetColumns = getTableColumns(targetTable as never) as Columns
    const ids = Array.isArray(dto)
      ? dto.map((d) => (d as Record<string, unknown>)[sourceKey])
      : [(dto as Record<string, unknown>)[sourceKey]]
    const conditions = [inArray(filterColumn, ids as never)]
    const filterCondition = this.buildWhere(filter as Filter<any>, targetColumns, targetTableName)
    if (filterCondition) {
      conditions.push(filterCondition)
    }
    const selects = { fk: filterColumn, ...this.buildAggregateSelect(aggregate, targetColumns) }
    let qb = this.options.db
      .select(selects)
      .from(targetTable)
      .where(and(...conditions))
    qb = qb.groupBy(filterColumn, ...this.buildGroupByChunks(aggregate, targetColumns))
    const rows = (await qb) as Record<string, unknown>[]
    if (!Array.isArray(dto)) {
      return rows.map((row) => this.convertAggregateRow(row, aggregate))
    }
    const byFk = new Map<unknown, AggregateResponse<Relation>[]>()
    for (const row of rows) {
      const list = byFk.get(row.fk) ?? []
      list.push(this.convertAggregateRow(row, aggregate))
      byFk.set(row.fk, list)
    }
    return new Map(dto.map((d) => [d, byFk.get((d as Record<string, unknown>)[sourceKey]) ?? []]))
  }

  /** Counts related rows with a grouped SQL COUNT, derived from the relations schema. */
  private async sqlCountRelations(
    relationName: string,
    entities: DTO | DTO[],
    filter: Filter<any>
  ): Promise<Map<DTO, number> | number | undefined> {
    const relation = this.relationInfo(this.options.relationsKey, relationName)
    if (!relation) {
      return undefined
    }
    const { filterColumn, targetTable, targetTableName, sourceKey } = this.fkRelation(relationName, 'countRelations')
    const ids = Array.isArray(entities)
      ? entities.map((dto) => (dto as Record<string, unknown>)[sourceKey])
      : [(entities as Record<string, unknown>)[sourceKey]]
    const conditions = [inArray(filterColumn, ids as never)]
    const filterCondition = this.buildWhere(filter, getTableColumns(targetTable as never), targetTableName)
    if (filterCondition) {
      conditions.push(filterCondition)
    }

    const rows = await this.options.db
      .select({ key: filterColumn, value: count() })
      .from(targetTable)
      .where(and(...conditions))
      .groupBy(filterColumn)
    const counts = new Map<unknown, number>(rows.map((row: { key: unknown; value: unknown }) => [row.key, Number(row.value)]))

    if (!Array.isArray(entities)) {
      return counts.get((entities as Record<string, unknown>)[sourceKey]) ?? 0
    }
    return new Map(entities.map((dto) => [dto, counts.get((dto as Record<string, unknown>)[sourceKey]) ?? 0]))
  }

  /** Internal shape of a relation definition in the `defineRelations()` output (rc.5). */
  private relationInfo(
    schemaKey: string | undefined,
    relationName: string
  ):
    | {
        relationType: string
        sourceColumns: Column[]
        targetColumns: Column[]
        targetTable: unknown
        targetTableName?: string
        through?: { source?: { _?: { column?: Column } }[]; target?: { _?: { column?: Column } }[] }
        throughTable?: unknown
      }
    | undefined {
    const schema = this.options.relations as Record<string, any> | undefined
    return schema?.[schemaKey as string]?.relations?.[relationName]
  }

  /** The column the parent values are matched against, and the own key holding those values, per relation kind. */
  private fkRelation(
    relationName: string,
    method: string
  ): {
    filterColumn: Column
    targetTable: unknown
    targetTableName?: string
    sourceKey: string
  } {
    const relation = this.relationInfo(this.options.relationsKey, relationName)
    if (!relation) {
      throw new Error('The relations schema is required: pass the defineRelations() output to the service')
    }
    if (relation.through || relation.throughTable) {
      throw new Error(`${method} does not support many-to-many (junction table) relations yet`)
    }
    if (relation.relationType === 'many') {
      if (relation.targetColumns.length !== 1) {
        throw new Error(`${method} does not support composite foreign keys yet`)
      }
      // one-to-many: the own primary key is the parent value, the children carry the fk
      return {
        filterColumn: relation.targetColumns[0],
        targetTable: relation.targetTable,
        targetTableName: relation.targetTableName,
        sourceKey: this.pkName
      }
    }
    if (relation.sourceColumns.length !== 1) {
      throw new Error(`${method} does not support composite foreign keys yet`)
    }
    // belongs-to: the own fk holds the target pk; match the target pk against those values
    return {
      filterColumn: this.tablePk(relation.targetTable),
      targetTable: relation.targetTable,
      targetTableName: relation.targetTableName,
      sourceKey: this.columnKey(this.options.table, relation.sourceColumns[0])
    }
  }

  /** Builds the select object for an aggregate query, keyed like the TypeORM adapter (`COUNT_field`, `GROUP_BY_field`). */
  private buildAggregateSelect(aggregate: AggregateQuery<any>, columns: Columns): Record<string, SQL> {
    const funcs = [
      ['COUNT', aggregate.count, count],
      ['SUM', aggregate.sum, sum],
      ['AVG', aggregate.avg, avg],
      ['MAX', aggregate.max, max],
      ['MIN', aggregate.min, min]
    ] as const
    const selects: Record<string, SQL> = {}
    for (const [name, fields, fn] of funcs) {
      for (const { field } of fields ?? []) {
        const column = columns[field as string]
        if (!column) {
          throw new Error(`Unknown aggregate field: ${String(field)}`)
        }
        selects[`${name}_${String(field)}`] = fn(column) as SQL
      }
    }
    for (const { field, args } of aggregate.groupBy ?? []) {
      const column = columns[field as string]
      if (!column) {
        throw new Error(`Unknown aggregate field: ${String(field)}`)
      }
      selects[`GROUP_BY_${String(field)}`] = this.buildGroupByChunk(args?.by, column)
    }
    if (!Object.keys(selects).length) {
      throw new BadRequestException('No aggregate fields found.')
    }
    return selects
  }

  private buildGroupByChunks(aggregate: AggregateQuery<any>, columns: Columns): SQL[] {
    return (aggregate.groupBy ?? []).map(({ field, args }) => {
      const column = columns[field as string]
      if (!column) {
        throw new Error(`Unknown aggregate field: ${String(field)}`)
      }
      return this.buildGroupByChunk(args?.by, column)
    })
  }

  /** Date-part chunk for a group-by field, per dialect. */
  private buildGroupByChunk(by: GroupBy | undefined, column: Column): SQL {
    if (!by) {
      return sql`${column}`
    }
    if (this.dialect === 'sqlite') {
      const format = { [GroupBy.DAY]: '%Y-%m-%d', [GroupBy.WEEK]: '%Y-%W', [GroupBy.MONTH]: '%Y-%m', [GroupBy.YEAR]: '%Y' }[by]
      return sql`strftime(${format}, ${column})`
    }
    if (this.dialect === 'pg') {
      const part = { [GroupBy.DAY]: 'day', [GroupBy.WEEK]: 'week', [GroupBy.MONTH]: 'month', [GroupBy.YEAR]: 'year' }[by]
      // inlined literal: Postgres only matches GROUP BY expressions with identical text, and two bound
      // params ($1/$2) would produce different texts for the same truncation
      return sql`date_trunc(${sql.raw(`'${part}'`)}, ${column})`
    }
    if (this.dialect === 'mysql') {
      if (by === GroupBy.DAY) {
        return sql`DATE(${column})`
      }
      if (by === GroupBy.WEEK) {
        return sql`DATE_SUB(DATE(${column}), INTERVAL WEEKDAY(${column}) DAY)`
      }
      if (by === GroupBy.MONTH) {
        return sql`DATE_FORMAT(${column}, '%Y-%m-01')`
      }
      return sql`DATE_FORMAT(${column}, '%Y-01-01')`
    }
    throw new Error(`Group by ${by} is not supported for the current dialect`)
  }

  /** Maps a raw aggregate row back to the core `AggregateResponse` shape. */
  private convertAggregateRow<T>(row: Record<string, unknown>, aggregate: AggregateQuery<T>): AggregateResponse<T> {
    const response: Record<string, unknown> = {}
    for (const func of ['count', 'sum', 'avg', 'max', 'min'] as const) {
      const fields = aggregate[func]
      if (fields?.length) {
        response[func] = Object.fromEntries(
          fields.map(({ field }) => {
            const raw = row[`${func.toUpperCase()}_${String(field)}`]
            // drivers return SUM/AVG as strings; the core contract types them as numbers
            return [field, func === 'max' || func === 'min' || raw === null ? raw : Number(raw)]
          })
        )
      }
    }
    if (aggregate.groupBy?.length) {
      response.groupBy = Object.fromEntries(aggregate.groupBy.map(({ field }) => [field, row[`GROUP_BY_${String(field)}`]]))
    }
    return response
  }

  /** Relational query API of the drizzle instance (requires `relationsKey` and `drizzle({ client, relations })`). */
  private get rqb(): Record<string, any> {
    const { db, relationsKey } = this.options
    if (!relationsKey) {
      throw new Error('relationsKey is required to query relations')
    }
    if (!db.query) {
      throw new Error('The drizzle instance has no relational query API: create it with drizzle({ client, relations })')
    }
    return db.query[relationsKey]
  }

  private async fetchOwnRow(
    dto: DTO,
    relationName: string,
    config: Record<string, unknown>
  ): Promise<Record<string, unknown> | undefined> {
    return await this.rqb.findFirst({
      where: { [this.pkName]: { eq: (dto as Record<string, unknown>)[this.pkName] } },
      with: { [relationName]: config }
    })
  }

  private async relatedByPk(dtos: DTO[], relationName: string, config: Record<string, unknown>): Promise<Map<unknown, unknown>> {
    const rows = await this.rqb.findMany({
      where: { [this.pkName]: { in: dtos.map((dto) => (dto as Record<string, unknown>)[this.pkName]) } },
      with: { [relationName]: config }
    })
    return new Map(rows.map((row: Record<string, unknown>) => [row[this.pkName], row[relationName]]))
  }

  private relationsQueryConfig(query: Query<any>, schemaKey?: string): Record<string, unknown> {
    const config: Record<string, unknown> = {}
    const where = this.buildRelationsFilter(query.filter, schemaKey)
    if (where) {
      config.where = where
    }
    const orderBy = this.buildRelationsOrderBy(query.sorting)
    if (orderBy) {
      config.orderBy = orderBy
    }
    const { limit, offset } = query.paging ?? {}
    if (limit !== undefined) {
      config.limit = limit
    }
    if (offset !== undefined) {
      config.offset = offset
    }
    return config
  }

  /** The schema key of a relation's target table, used to resolve nested relation filters on reads. */
  private relationsTargetKey(relationName: string): string | undefined {
    return this.relationInfo(this.options.relationsKey, relationName)?.targetTableName
  }

  /**
   * Maps a core filter to a relational query v2 object filter.
   * The v2 API rejects SQL conditions in `where`; groupings are the uppercase AND/OR keys.
   */
  protected buildRelationsFilter(filter: Filter<unknown> | undefined, schemaKey?: string): Record<string, unknown> | undefined {
    if (!filter) {
      return undefined
    }

    const result: Record<string, unknown> = {}
    const andParts = (filter.and ?? []).map((f) => this.buildRelationsFilter(f, schemaKey)).filter(isDefined)
    if (andParts.length) {
      result.AND = andParts
    }
    const orParts = (filter.or ?? []).map((f) => this.buildRelationsFilter(f, schemaKey)).filter(isDefined)
    if (orParts.length) {
      result.OR = orParts
    }
    for (const [field, comparison] of Object.entries(filter) as unknown as [string, Record<string, unknown>][]) {
      if (field === 'and' || field === 'or') {
        continue
      }
      const relation = this.relationInfo(schemaKey ?? this.options.relationsKey, field)
      if (relation) {
        // RQB v2 filters on relations natively by key; the nested core filter still needs its operators mapped
        const nested = this.buildRelationsFilter(comparison, relation.targetTableName)
        if (nested) {
          result[field] = nested
        }
        continue
      }
      result[field] = this.buildRelationsComparison(comparison)
    }
    return Object.keys(result).length ? result : undefined
  }

  protected buildRelationsComparison(comparison: Record<string, unknown>): Record<string, unknown> {
    const conditions = Object.entries(comparison).map(([op, value]) => this.buildRelationsCondition(op, value))
    return conditions.length === 1 ? conditions[0] : { AND: conditions }
  }

  protected buildRelationsCondition(op: string, value: unknown): Record<string, unknown> {
    switch (op) {
      case 'eq':
      case 'is':
        return value === null ? { isNull: true } : { eq: value }
      case 'neq':
      case 'isNot':
        return value === null ? { isNotNull: true } : { ne: value }
      case 'gt':
        return { gt: value }
      case 'gte':
        return { gte: value }
      case 'lt':
        return { lt: value }
      case 'lte':
        return { lte: value }
      case 'in':
        return { in: value }
      case 'notIn':
        return { notIn: value }
      case 'between': {
        const { lower, upper } = value as CommonFieldComparisonBetweenType<never>
        return { AND: [{ gte: lower }, { lte: upper }] }
      }
      case 'notBetween': {
        const { lower, upper } = value as CommonFieldComparisonBetweenType<never>
        return { OR: [{ lt: lower }, { gt: upper }] }
      }
      case 'like':
        return { like: value }
      case 'notLike':
        return { notLike: value }
      // LIKE is already case-insensitive for ASCII on SQLite/MySQL; Postgres needs the ilike operators
      case 'iLike':
        return this.dialect === 'pg' ? { ilike: value } : { like: value }
      case 'notILike':
        return this.dialect === 'pg' ? { notIlike: value } : { notLike: value }
      default:
        throw new Error(`Unsupported filter operator: ${op}`)
    }
  }

  protected buildRelationsOrderBy(
    sorting: SortField<unknown>[] | undefined
  ):
    | Record<string, string>
    | ((fields: Record<string, Column>, ops: { sql: typeof sql; asc: typeof asc; desc: typeof desc }) => SQL[])
    | undefined {
    if (!sorting?.length) {
      return undefined
    }
    if (sorting.some((s) => s.nulls)) {
      if (this.dialect === 'mysql') {
        throw new Error('SortNulls is not supported on MySQL yet')
      }
      // the rc.5 object form has no null placement; the function form receives the columns and the order operators
      return (fields, ops) =>
        sorting.map((s) => {
          const order =
            s.direction === SortDirection.DESC ? ops.desc(fields[s.field as string]) : ops.asc(fields[s.field as string])
          return s.nulls ? ops.sql`${order} ${ops.sql.raw(s.nulls)}` : order
        })
    }
    return Object.fromEntries(sorting.map((s) => [s.field as string, s.direction === SortDirection.DESC ? 'desc' : 'asc']))
  }

  private asRelatedRows<Relation extends object>(value: unknown): Relation[] {
    if (Array.isArray(value)) {
      return value as Relation[]
    }
    return value ? [value as Relation] : []
  }

  private singleRelatedRow<Relation extends object>(value: unknown, relationName: string): Relation | undefined {
    if (Array.isArray(value)) {
      throw new Error(`findRelation expects a single-row relation; use queryRelations for "${relationName}"`)
    }
    return (value as Relation) ?? undefined
  }

  protected buildWhere(filter: Filter<DTO> | undefined, columns: Columns = this.columns, schemaKey?: string): SQL | undefined {
    if (!filter) {
      return undefined
    }

    const conditions: SQL[] = []
    const andParts = (filter.and ?? []).map((f) => this.buildWhere(f, columns, schemaKey)).filter(isDefined)
    if (andParts.length) {
      conditions.push(and(...andParts) as SQL)
    }
    const orParts = (filter.or ?? []).map((f) => this.buildWhere(f, columns, schemaKey)).filter(isDefined)
    if (orParts.length) {
      conditions.push(or(...orParts) as SQL)
    }
    for (const [field, comparison] of Object.entries(filter) as unknown as [string, Record<string, unknown>][]) {
      if (field === 'and' || field === 'or') {
        continue
      }
      const column = columns[field]
      if (!column) {
        const relationCondition = this.buildRelationFilterCondition(field, comparison as Filter<any>, schemaKey, columns)
        if (!relationCondition) {
          throw new Error(`Unknown filter field: ${field}`)
        }
        conditions.push(relationCondition)
        continue
      }
      conditions.push(this.buildComparison(column, comparison))
    }

    if (!conditions.length) {
      return undefined
    }
    return and(...conditions)
  }

  /**
   * SQL condition for a relation filter key: the own key must appear in the related rows
   * matching the nested filter (IN-subquery), for fk, belongs-to and junction relations.
   */
  private buildRelationFilterCondition(
    field: string,
    filter: Filter<any>,
    schemaKey: string | undefined,
    columns: Columns
  ): SQL | undefined {
    const relation = this.relationInfo(schemaKey ?? this.options.relationsKey, field)
    if (!relation) {
      return undefined
    }
    const targetColumns = getTableColumns(relation.targetTable as never) as Columns
    const innerWhere = this.buildWhere(filter, targetColumns, relation.targetTableName)
    if (relation.through || relation.throughTable) {
      if (relation.through?.source?.length !== 1 || relation.through?.target?.length !== 1) {
        throw new Error(`${field} filter does not support composite junction keys yet`)
      }
      const sourceColumn = relation.through?.source?.[0]?._?.column
      const targetColumn = relation.through?.target?.[0]?._?.column
      if (!relation.throughTable || !sourceColumn || !targetColumn) {
        throw new Error(`${field} filter could not resolve the junction table columns of the relation`)
      }
      const subquery = this.options.db
        .select({ value: sourceColumn })
        .from(relation.throughTable)
        .innerJoin(relation.targetTable, eq(this.tablePk(relation.targetTable), targetColumn))
        .where(innerWhere)
      return inArray(this.pkFromColumns(columns), subquery as unknown as SQL)
    }
    if (relation.relationType === 'many') {
      if (relation.targetColumns.length !== 1) {
        throw new Error(`${field} filter does not support composite foreign keys yet`)
      }
      const subquery = this.options.db.select({ value: relation.targetColumns[0] }).from(relation.targetTable).where(innerWhere)
      return inArray(this.pkFromColumns(columns), subquery as unknown as SQL)
    }
    if (relation.sourceColumns.length !== 1) {
      throw new Error(`${field} filter does not support composite foreign keys yet`)
    }
    const subquery = this.options.db
      .select({ value: this.tablePk(relation.targetTable) })
      .from(relation.targetTable)
      .where(innerWhere)
    return inArray(relation.sourceColumns[0], subquery as unknown as SQL)
  }

  protected buildComparison(column: Column, comparison: Record<string, unknown>): SQL {
    const conditions = Object.entries(comparison).map(([op, value]) => this.buildCondition(op, value, column))
    return and(...conditions) as SQL
  }

  protected buildCondition(op: string, value: unknown, column: Column): SQL {
    switch (op) {
      case 'eq':
      case 'is':
        return value === null ? isNull(column) : eq(column, value as never)
      case 'neq':
      case 'isNot':
        return (value === null ? not(isNull(column)) : ne(column, value as never)) as SQL
      case 'gt':
        return gt(column, value as never)
      case 'gte':
        return gte(column, value as never)
      case 'lt':
        return lt(column, value as never)
      case 'lte':
        return lte(column, value as never)
      case 'in':
        return inArray(column, value as never)
      case 'notIn':
        return notInArray(column, value as never)
      case 'between': {
        const { lower, upper } = value as CommonFieldComparisonBetweenType<never>
        return between(column, lower, upper)
      }
      case 'notBetween': {
        const { lower, upper } = value as CommonFieldComparisonBetweenType<never>
        return notBetween(column, lower, upper)
      }
      case 'like':
        return like(column, value as string)
      case 'notLike':
        return not(like(column, value as string)) as SQL
      case 'iLike':
        return this.dialect === 'pg' ? ilike(column, value as string) : like(column, value as string)
      case 'notILike':
        return this.dialect === 'pg' ? (not(ilike(column, value as string)) as SQL) : (not(like(column, value as string)) as SQL)
      default:
        throw new Error(`Unsupported filter operator: ${op}`)
    }
  }

  protected buildOrderBy(sorting: SortField<DTO>[] | undefined): SQL[] {
    return (sorting ?? []).map((s) => {
      if (s.nulls && this.dialect === 'mysql') {
        throw new Error('SortNulls is not supported on MySQL yet')
      }
      const column = this.columns[s.field as string]
      if (!column) {
        throw new Error(`Unknown sort field: ${String(s.field)}`)
      }
      const order = s.direction === SortDirection.DESC ? desc(column) : asc(column)
      // SortNulls values are the SQL keywords themselves ('NULLS FIRST' / 'NULLS LAST')
      return s.nulls ? sql`${order} ${sql.raw(s.nulls)}` : order
    })
  }
}
