import { Column, DeleteDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm'

import { TestSoftDeleteRelation } from './test-soft-delete.relation'

@Entity({ orderBy: { testEntityPk: 'ASC' } })
export class TestSoftDeleteEntity {
  @PrimaryColumn({ name: 'test_entity_pk' })
  testEntityPk!: string

  @Column({ name: 'string_type' })
  stringType!: string

  @Column({ name: 'bool_type' })
  boolType!: boolean

  @Column({ name: 'number_type' })
  numberType!: number

  @Column({ name: 'date_type' })
  dateType!: Date

  @DeleteDateColumn({ name: 'deleted_at' })
  deletedAt?: Date

  @ManyToOne(() => TestSoftDeleteRelation, { nullable: true })
  @JoinColumn({ name: 'soft_delete_relation_id' })
  softDeleteRelation?: TestSoftDeleteRelation
}
