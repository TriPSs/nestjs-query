import { ID, ObjectType } from '@nestjs/graphql'
import { FilterableField, KeySet } from '@ptc-org/nestjs-query-graphql'

@ObjectType('Tag')
@KeySet(['id'])
export class TagDTO {
  @FilterableField(() => ID)
  id!: number

  @FilterableField()
  name!: string
}
