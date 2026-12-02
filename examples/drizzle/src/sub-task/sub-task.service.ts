import { Injectable } from '@nestjs/common'
import { DrizzleQueryService } from '@ptc-org/nestjs-query-drizzle'

import { DrizzleConnection, relations } from '../drizzle.provider'
import { SubTaskDTO } from './dto/sub-task.dto'
import { subTasks } from './sub-task.table'

@Injectable()
export class SubTaskService extends DrizzleQueryService<SubTaskDTO> {
  constructor(connection: DrizzleConnection) {
    super({ db: connection.db, table: subTasks, relationsKey: 'subTasks', relations })
  }
}
