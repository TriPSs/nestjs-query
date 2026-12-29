// this is needed to create a query builder in typeorm :(
import { DataSource, DataSourceOptions } from 'typeorm'

import { RelationOfTestRelationEntity } from './relation-of-test-relation.entity'
import { seed } from './seeds'
import { TestEntity } from './test.entity'
import { TestCompositeEntity } from './test-composite.entity'
import { TestEntityRelationEntity } from './test-entity-relation.entity'
import { TestRelation } from './test-relation.entity'
import { TestSoftDeleteEntity } from './test-soft-delete.entity'
import { TestSoftDeleteRelation } from './test-soft-delete.relation'
import { TestVirtualColumnEntity } from './test-virtual-column.entity'
import { TestVirtualColumnRelation } from './test-virtual-column.relation'

export const CONNECTION_OPTIONS: DataSourceOptions = {
  type: 'better-sqlite3',
  database: ':memory:',
  dropSchema: true,
  entities: [
    TestEntity,
    TestSoftDeleteEntity,
    TestRelation,
    TestEntityRelationEntity,
    RelationOfTestRelationEntity,
    TestCompositeEntity,
    TestSoftDeleteRelation,
    TestVirtualColumnEntity,
    TestVirtualColumnRelation
  ],
  synchronize: true,
  logging: false
}

export async function createTestConnection(): Promise<DataSource> {
  const dataSource = new DataSource(CONNECTION_OPTIONS)
  await dataSource.initialize()
  return dataSource
}

const tables = [
  'test_entity',
  'relation_of_test_relation_entity',
  'test_relation',
  'test_entity_relation_entity',
  'test_soft_delete_entity',
  'test_soft_delete_relation',
  'test_composite_entity',
  'test_entity_many_test_relations_test_relation'
]
export const truncate = async (connection: DataSource): Promise<void> => {
  await tables.reduce(async (prev, table) => {
    await prev
    await connection.query(`DELETE
                            FROM ${table}`)
  }, Promise.resolve())
}

export const refresh = async (connection: DataSource): Promise<void> => {
  await truncate(connection)
  return seed(connection)
}
