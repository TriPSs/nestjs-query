import { Field, InputType } from '@nestjs/graphql'
import { IsBoolean, IsNumber, IsString, MaxLength } from 'class-validator'

@InputType('SubTaskInput')
export class SubTaskInputDTO {
  @IsString()
  @MaxLength(20)
  @Field()
  title!: string

  @IsBoolean()
  @Field()
  completed!: boolean

  @IsNumber()
  @Field()
  todoItemId!: number
}
