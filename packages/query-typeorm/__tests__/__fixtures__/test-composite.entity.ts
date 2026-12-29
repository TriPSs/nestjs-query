import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm'

import { TestRelation } from './test-relation.entity'

@Entity()
export class TestCompositeEntity {
  @PrimaryColumn({ name: 'composite_pk_1' })
  pk1!: string

  @PrimaryColumn({ name: 'composite_pk_2' })
  pk2!: string

  @Column({ name: 'string_type' })
  stringType!: string

  @ManyToOne(() => TestRelation, { nullable: true })
  @JoinColumn({ name: 'test_relation_id' })
  testRelation?: TestRelation
}
