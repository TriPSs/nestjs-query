import { ObjectType, Resolver } from '@nestjs/graphql'
import { describe, expect, it } from 'vitest'

import { CRUDResolver, FilterableField, PagingStrategies } from '../../src'
import { createResolvers } from '../../src/providers/resolver.provider'
import { generateSchema, TestService } from '../__fixtures__'

const section = (sdl: string, typeName: string): string =>
  sdl.split('\n\n').find((block) => block.startsWith(`type ${typeName} {`)) ?? ''

// `TypeMetadataStorage` is a process-wide singleton and every schema build includes
// the types registered by previous builds: each test defines its own DTO class with
// a unique name, and the tests asserting the absence of group-by artifacts run first.
describe('aggregate group by', () => {
  it('does not create the group-by type when aggregate is disabled', async () => {
    @ObjectType('NoAggregateDTO')
    class NoAggregateDTO {
      @FilterableField()
      id!: number

      @FilterableField()
      createdAt!: Date
    }

    const sdl = await generateSchema(
      createResolvers([
        {
          DTOClass: NoAggregateDTO,
          ServiceClass: TestService,
          pagingStrategy: PagingStrategies.NONE
        }
      ])
    )

    expect(sdl).not.toContain('AggregateGroupBy')
    expect(sdl).not.toContain('(by:')
  })

  it('exposes the by argument on the group-by type for manually composed resolvers', async () => {
    @ObjectType('ManualDateDTO')
    class ManualDateDTO {
      @FilterableField()
      id!: number

      @FilterableField()
      createdAt!: Date
    }

    @Resolver(() => ManualDateDTO)
    class ManualResolver extends CRUDResolver(ManualDateDTO, { aggregate: { enabled: true } }) {}

    const sdl = await generateSchema([ManualResolver])

    expect(section(sdl, 'ManualDateDTOAggregateGroupBy')).toContain('createdAt(by: GroupBy! = DAY)')
    expect(sdl).toMatch(/^enum GroupBy \{/m)
    expect(section(sdl, 'ManualDateDTO')).not.toContain('(by:')
  })

  it('exposes the by argument on the group-by type for auto resolvers', async () => {
    @ObjectType('AutoDateDTO')
    class AutoDateDTO {
      @FilterableField()
      id!: number

      @FilterableField()
      createdAt!: Date
    }

    const sdl = await generateSchema(
      createResolvers([
        {
          DTOClass: AutoDateDTO,
          ServiceClass: TestService,
          aggregate: { enabled: true },
          pagingStrategy: PagingStrategies.NONE
        }
      ])
    )

    expect(section(sdl, 'AutoDateDTOAggregateGroupBy')).toContain('createdAt(by: GroupBy! = DAY)')
    expect(sdl).toMatch(/^enum GroupBy \{/m)
    expect(section(sdl, 'AutoDateDTO')).not.toContain('(by:')
  })

  it('declares the by argument on the schema name of renamed date fields', async () => {
    @ObjectType('RenamedDateDTO')
    class RenamedDateDTO {
      @FilterableField({ name: 'renamedDate' })
      created!: Date
    }

    @Resolver(() => RenamedDateDTO)
    class RenamedResolver extends CRUDResolver(RenamedDateDTO, { aggregate: { enabled: true } }) {}

    const sdl = await generateSchema([RenamedResolver])

    expect(section(sdl, 'RenamedDateDTOAggregateGroupBy')).toContain('renamedDate(by: GroupBy! = DAY)')
  })

  it('does not add the by argument to non-date fields', async () => {
    @ObjectType('FloatFieldDTO')
    class FloatFieldDTO {
      @FilterableField()
      id!: number
    }

    @Resolver(() => FloatFieldDTO)
    class FloatResolver extends CRUDResolver(FloatFieldDTO, { aggregate: { enabled: true } }) {}

    const sdl = await generateSchema([FloatResolver])

    expect(section(sdl, 'FloatFieldDTOAggregateGroupBy')).toContain('id: Float')
    expect(section(sdl, 'FloatFieldDTOAggregateGroupBy')).not.toContain('(by:')
  })
})
