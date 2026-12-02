import { Global, Injectable, Module, OnApplicationShutdown } from '@nestjs/common'
import { defineRelations } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'

import { connectionUrl } from './config'
import { subTasks } from './sub-task/sub-task.table'
import { tags } from './tag/tag.table'
import { todoItemsTags } from './tag/todo-item-tag.table'
import { todoItems } from './todo-item/todo-item.table'

/** The relations schema must contain every table that takes part in relational queries. */
export const relations = defineRelations({ todoItems, subTasks, tags, todoItemsTags }, (r) => ({
  todoItems: {
    subTasks: r.many.subTasks(),
    tags: r.many.tags({ from: r.todoItems.id.through(r.todoItemsTags.todoItemId), to: r.tags.id.through(r.todoItemsTags.tagId) })
  },
  subTasks: { todoItem: r.one.todoItems({ from: r.subTasks.todoItemId, to: r.todoItems.id }) },
  tags: {
    todoItems: r.many.todoItems({
      from: r.tags.id.through(r.todoItemsTags.tagId),
      to: r.todoItems.id.through(r.todoItemsTags.todoItemId)
    })
  }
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
