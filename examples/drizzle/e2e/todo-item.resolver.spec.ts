import { INestApplication, ValidationPipe } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { CursorConnectionType } from '@ptc-org/nestjs-query-graphql'
import request from 'supertest'

import { AppModule } from '../src/app.module'
import { SubTaskDTO } from '../src/sub-task/dto/sub-task.dto'
import { TagDTO } from '../src/tag/dto/tag.dto'
import { TodoItemDTO } from '../src/todo-item/dto/todo-item.dto'
import { refresh, truncate } from './fixtures'
import {
  edgeNodes,
  pageInfoField,
  subTaskAggregateFields,
  subTaskFields,
  todoItemAggregateFields,
  todoItemFields
} from './graphql-fragments'

describe('TodoItemResolver (drizzle - e2e)', () => {
  let app: INestApplication

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule]
    }).compile()

    app = moduleRef.createNestApplication()
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
        skipMissingProperties: false,
        forbidUnknownValues: true
      })
    )

    await app.init()
    await refresh()
  })

  afterAll(async () => {
    await truncate()
    await app.close()
  })

  describe('find one', () => {
    it(`should find a todo item by id`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `{
            todoItem(id: 1) {
              ${todoItemFields}
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          expect(body).toEqual({
            data: {
              todoItem: {
                id: '1',
                title: 'Create Nest App',
                description: null,
                completed: true,
                priority: 1
              }
            }
          })
        }))

    it(`should reject with an error when the todo item does not exist`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `{
            todoItem(id: 999) {
              ${todoItemFields}
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          expect(body.errors.length).toBe(1)
          expect(body.errors[0].message).toContain('Record with id 999 not found')
        }))
  })

  describe('query', () => {
    it(`should return all todo items with a total count`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `{
            todoItems {
              totalCount
              ${pageInfoField}
              ${edgeNodes(todoItemFields)}
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          const { data } = body
          expect(data.todoItems.totalCount).toBe(5)
          expect(data.todoItems.edges).toHaveLength(5)
        }))

    it(`should filter todo items by equality`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `{
            todoItems(filter: { completed: { is: true } }) {
              ${edgeNodes(todoItemFields)}
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          const { edges }: CursorConnectionType<TodoItemDTO> = body.data.todoItems
          expect(edges.map((e) => e.node.id)).toEqual(['1'])
        }))

    it(`should filter todo items with a like`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `{
            todoItems(filter: { title: { like: "Create%" } }) {
              ${edgeNodes(todoItemFields)}
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          expect(body.data.todoItems.edges).toHaveLength(3)
        }))

    it(`should filter todo items with a between`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `{
            todoItems(filter: { priority: { between: { lower: 2, upper: 4 } } }, sorting: [{ field: id, direction: ASC }]) {
              ${edgeNodes(todoItemFields)}
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          const { edges }: CursorConnectionType<TodoItemDTO> = body.data.todoItems
          expect(edges.map((e) => e.node.id)).toEqual(['2', '3', '4'])
        }))

    it(`should page and sort todo items`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `{
            todoItems(sorting: [{ field: id, direction: ASC }], paging: { first: 2 }) {
              ${pageInfoField}
              ${edgeNodes(todoItemFields)}
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          const { data } = body
          const { edges, pageInfo }: CursorConnectionType<TodoItemDTO> = data.todoItems
          expect(edges.map((e) => e.node.id)).toEqual(['1', '2'])
          expect(pageInfo.hasNextPage).toBe(true)
          expect(pageInfo.hasPreviousPage).toBe(false)
        }))

    it(`should aggregate todo items`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `{
            todoItemAggregate {
              ${todoItemAggregateFields}
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          expect(body.data.todoItemAggregate).toEqual([
            {
              count: { id: 5, title: 5, completed: 5, priority: 5 },
              sum: { id: 15, priority: 15 },
              avg: { id: 3, priority: 3 },
              min: { id: '1', priority: 1 },
              max: { id: '5', priority: 5 }
            }
          ])
        }))

    it(`should aggregate todo items with a group by`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `{
            todoItemAggregate {
              groupBy {
                completed
              }
              count {
                id
              }
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          const results: { groupBy: { completed: boolean }; count: { id: number } }[] = body.data.todoItemAggregate
          expect(results).toHaveLength(2)
          const completed = results.find((r) => r.groupBy.completed)
          const uncompleted = results.find((r) => !r.groupBy.completed)
          expect(completed?.count.id).toBe(1)
          expect(uncompleted?.count.id).toBe(4)
        }))

    it(`should return the sub task relations of a todo item`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `{
            todoItem(id: 1) {
              subTasks(sorting: [{ field: id, direction: ASC }]) {
                ${edgeNodes(subTaskFields)}
              }
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          const { edges }: CursorConnectionType<SubTaskDTO> = body.data.todoItem.subTasks
          expect(edges).toHaveLength(3)
          edges.forEach((e) => expect(e.node.todoItemId).toBe(1))
        }))

    it(`should return the parent todo item of a sub task`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `{
            subTask(id: 1) {
              todoItem {
                ${todoItemFields}
              }
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          expect(body.data.subTask.todoItem.title).toBe('Create Nest App')
        }))

    it(`should return the sub task aggregates of a todo item`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `{
            todoItem(id: 1) {
              subTasksAggregate {
                ${subTaskAggregateFields}
              }
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          expect(body.data.todoItem.subTasksAggregate).toEqual([{ count: { id: 3, title: 3, todoItemId: 3 } }])
        }))

    it(`should return the tags of a todo item through the junction table`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `{
            todoItem(id: 1) {
              tags(sorting: [{ field: id, direction: ASC }]) {
                edges { node { id name } }
              }
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          const { edges }: CursorConnectionType<TagDTO> = body.data.todoItem.tags
          expect(edges.map((e) => e.node.name)).toEqual(['Home', 'Urgent'])
        }))

    it(`should filter sub tasks through their parent todo item`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `{
            subTasks(filter: { todoItem: { title: { like: "How to create%" } } }, sorting: [{ field: id, direction: ASC }]) {
              ${edgeNodes(subTaskFields)}
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          const { edges }: CursorConnectionType<SubTaskDTO> = body.data.subTasks
          expect(edges.map((e) => e.node.todoItemId)).toEqual([5, 5, 5])
        }))

    it(`should filter todo items through their tags junction`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `{
            todoItems(filter: { tags: { name: { eq: "Work" } } }, sorting: [{ field: id, direction: ASC }]) {
              edges { node { title } }
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          const { edges }: CursorConnectionType<TodoItemDTO> = body.data.todoItems
          expect(edges.map((e) => e.node.title)).toEqual(['Create Entity'])
        }))
  })

  describe('create', () => {
    it(`should create a todo item`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `mutation {
            createOneTodoItem(input: { todoItem: { title: "Created by e2e", completed: false } }) {
              id
              title
              completed
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          expect(body.data.createOneTodoItem.title).toBe('Created by e2e')
          expect(body.data.createOneTodoItem.completed).toBe(false)
        }))

    it(`should create many todo items`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `mutation {
            createManyTodoItems(input: {
              todoItems: [
                { title: "Created by e2e A", completed: false },
                { title: "Created by e2e B", completed: false }
              ]
            }) {
              id
              title
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          const created: TodoItemDTO[] = body.data.createManyTodoItems
          expect(created.map((t) => t.title)).toEqual(['Created by e2e A', 'Created by e2e B'])
        }))
  })

  describe('update', () => {
    it(`should update a todo item`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `mutation {
            updateOneTodoItem(input: { id: 5, update: { title: "Updated by e2e", completed: true } }) {
              id
              title
              completed
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          expect(body.data.updateOneTodoItem).toEqual({ id: '5', title: 'Updated by e2e', completed: true })
        }))

    it(`should update many todo items`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `mutation {
            updateManyTodoItems(input: { update: { completed: true }, filter: { title: { like: "Created%" } } }) {
              updatedCount
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          expect(body.data.updateManyTodoItems.updatedCount).toBe(3)
        }))
  })

  describe('delete', () => {
    it(`should delete a todo item`, async () => {
      const { body: created } = await request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `mutation {
            createOneTodoItem(input: { todoItem: { title: "To be deleted", completed: false } }) {
              id
            }
          }`
        })
        .expect(200)

      const id = created.data.createOneTodoItem.id
      await request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `mutation {
            deleteOneTodoItem(input: { id: ${id} }) {
              id
              title
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          expect(body.data.deleteOneTodoItem.title).toBe('To be deleted')
        })
    })

    it(`should delete many todo items`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `mutation {
            deleteManyTodoItems(input: { filter: { title: { like: "Created by e2e%" } } }) {
              deletedCount
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          expect(body.data.deleteManyTodoItems.deletedCount).toBe(3)
        }))
  })

  describe('tags (junction mutations)', () => {
    it(`should add tags to a todo item`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `mutation {
            addTagsToTodoItem(input: { id: 3, relationIds: [1, 2] }) {
              id
              tags(sorting: [{ field: id, direction: ASC }]) {
                edges { node { name } }
              }
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          const { edges }: CursorConnectionType<TagDTO> = body.data.addTagsToTodoItem.tags
          expect(edges.map((e) => e.node.name)).toEqual(['Home', 'Urgent'])
        }))

    it(`should ignore already attached tags on add`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `mutation {
            addTagsToTodoItem(input: { id: 1, relationIds: [1] }) {
              id
              tags(sorting: [{ field: id, direction: ASC }]) {
                edges { node { name } }
              }
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          const { edges }: CursorConnectionType<TagDTO> = body.data.addTagsToTodoItem.tags
          expect(edges.map((e) => e.node.name)).toEqual(['Home', 'Urgent'])
        }))

    it(`should replace the tags of a todo item on set`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `mutation {
            setTagsOnTodoItem(input: { id: 2, relationIds: [1] }) {
              id
              tags(sorting: [{ field: id, direction: ASC }]) {
                edges { node { name } }
              }
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          const { edges }: CursorConnectionType<TagDTO> = body.data.setTagsOnTodoItem.tags
          expect(edges.map((e) => e.node.name)).toEqual(['Home'])
        }))

    it(`should remove tags from a todo item`, () =>
      request(app.getHttpServer())
        .post('/graphql')
        .send({
          operationName: null,
          variables: {},
          query: `mutation {
            removeTagsFromTodoItem(input: { id: 1, relationIds: [2] }) {
              id
              tags(sorting: [{ field: id, direction: ASC }]) {
                edges { node { name } }
              }
            }
          }`
        })
        .expect(200)
        .then(({ body }) => {
          const { edges }: CursorConnectionType<TagDTO> = body.data.removeTagsFromTodoItem.tags
          expect(edges.map((e) => e.node.name)).toEqual(['Home'])
        }))
  })
})
