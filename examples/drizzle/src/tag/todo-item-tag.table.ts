import { integer, pgTable, primaryKey } from 'drizzle-orm/pg-core'

import { tags } from './tag.table'
import { todoItems } from '../todo-item/todo-item.table'

export const todoItemsTags = pgTable(
  'todo_items_tags',
  {
    todoItemId: integer('todo_item_id')
      .notNull()
      .references(() => todoItems.id),
    tagId: integer('tag_id')
      .notNull()
      .references(() => tags.id)
  },
  (t) => [primaryKey({ columns: [t.todoItemId, t.tagId] })]
)
