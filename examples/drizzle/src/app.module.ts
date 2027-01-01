import { ApolloDriver } from '@nestjs/apollo'
import { Module } from '@nestjs/common'
import { GraphQLModule } from '@nestjs/graphql'

import { formatGraphqlError } from '../../helpers'
import { DrizzleModule } from './drizzle.provider'
import { SubTaskModule } from './sub-task/sub-task.module'
import { TodoItemModule } from './todo-item/todo-item.module'

@Module({
  imports: [
    DrizzleModule,
    GraphQLModule.forRoot({
      driver: ApolloDriver,
      autoSchemaFile: 'examples/drizzle/schema.gql',
      formatError: formatGraphqlError
    }),
    SubTaskModule,
    TodoItemModule
  ]
})
export class AppModule {}
