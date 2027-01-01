import { boolean, integer, pgTable, serial, timestamp, varchar } from 'drizzle-orm/pg-core'

export const todoItems = pgTable('todo_items', {
  id: serial('id').primaryKey(),
  title: varchar('title', { length: 50 }).notNull(),
  description: varchar('description'),
  completed: boolean('completed').notNull().default(false),
  priority: integer('priority').notNull().default(0),
  created: timestamp('created').notNull().defaultNow(),
  updated: timestamp('updated').notNull().defaultNow()
})
