import { Injectable } from '@nestjs/common'
import { DrizzleQueryService } from '@ptc-org/nestjs-query-drizzle'

import { DrizzleConnection, relations } from '../drizzle.provider'
import { TodoItemDTO } from './dto/todo-item.dto'
import { todoItems } from './todo-item.table'

@Injectable()
export class TodoItemService extends DrizzleQueryService<TodoItemDTO> {
  constructor(connection: DrizzleConnection) {
    super({ db: connection.db, table: todoItems, relationsKey: 'todoItems', relations })
  }
}
