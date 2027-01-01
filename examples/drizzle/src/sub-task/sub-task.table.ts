import { boolean, integer, pgTable, serial, timestamp, varchar } from 'drizzle-orm/pg-core'

import { todoItems } from '../todo-item/todo-item.table'

export const subTasks = pgTable('sub_tasks', {
  id: serial('id').primaryKey(),
  title: varchar('title', { length: 50 }).notNull(),
  description: varchar('description'),
  completed: boolean('completed').notNull().default(false),
  todoItemId: integer('todo_item_id')
    .notNull()
    .references(() => todoItems.id),
  created: timestamp('created').notNull().defaultNow(),
  updated: timestamp('updated').notNull().defaultNow()
})
