import { Module } from '@nestjs/common'
import { NestjsQueryGraphQLModule } from '@ptc-org/nestjs-query-graphql'

import { SubTaskDTO } from './dto/sub-task.dto'
import { SubTaskInputDTO } from './dto/subtask-input.dto'
import { SubTaskUpdateDTO } from './dto/subtask-update.dto'
import { SubTaskService } from './sub-task.service'

@Module({
  imports: [
    NestjsQueryGraphQLModule.forFeature({
      services: [SubTaskService],
      resolvers: [
        {
          DTOClass: SubTaskDTO,
          ServiceClass: SubTaskService,
          CreateDTOClass: SubTaskInputDTO,
          UpdateDTOClass: SubTaskUpdateDTO
        }
      ]
    })
  ]
})
export class SubTaskModule {}
