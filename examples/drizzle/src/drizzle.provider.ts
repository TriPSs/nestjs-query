import { Global, Injectable, Module, OnApplicationShutdown } from '@nestjs/common'
import { defineRelations } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'

import { connectionUrl } from './config'
import { subTasks } from './sub-task/sub-task.table'
import { todoItems } from './todo-item/todo-item.table'

/** The relations schema must contain every table that takes part in relational queries. */
export const relations = defineRelations({ todoItems, subTasks }, (r) => ({
  todoItems: { subTasks: r.many.subTasks() },
  subTasks: { todoItem: r.one.todoItems({ from: r.subTasks.todoItemId, to: r.todoItems.id }) }
}))

@Injectable()
export class DrizzleConnection implements OnApplicationShutdown {
  private readonly pool = new Pool({ connectionString: connectionUrl })

  readonly db = drizzle({ client: this.pool, relations })

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end()
  }
}

@Global()
@Module({
  providers: [DrizzleConnection],
  exports: [DrizzleConnection]
})
export class DrizzleModule {}
