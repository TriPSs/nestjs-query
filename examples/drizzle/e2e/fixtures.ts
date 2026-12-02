import { Pool } from 'pg'

import { connectionUrl } from '../src/config'

let pool: Pool | undefined

const getPool = (): Pool => {
  pool ??= new Pool({ connectionString: connectionUrl })
  return pool
}

/** Drizzle has no schema sync: the tables are created (idempotently) before seeding. */
const createTables = async (): Promise<void> => {
  await getPool().query(`
    CREATE TABLE IF NOT EXISTS todo_items (
      id SERIAL PRIMARY KEY,
      title VARCHAR(50) NOT NULL,
      description VARCHAR,
      completed BOOLEAN NOT NULL DEFAULT FALSE,
      priority INTEGER NOT NULL DEFAULT 0,
      created TIMESTAMP NOT NULL DEFAULT NOW(),
      updated TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS sub_tasks (
      id SERIAL PRIMARY KEY,
      title VARCHAR(50) NOT NULL,
      description VARCHAR,
      completed BOOLEAN NOT NULL DEFAULT FALSE,
      todo_item_id INTEGER NOT NULL REFERENCES todo_items(id),
      created TIMESTAMP NOT NULL DEFAULT NOW(),
      updated TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS tags (
      id SERIAL PRIMARY KEY,
      name VARCHAR(50) NOT NULL
    );
    CREATE TABLE IF NOT EXISTS todo_items_tags (
      todo_item_id INTEGER NOT NULL REFERENCES todo_items(id),
      tag_id INTEGER NOT NULL REFERENCES tags(id),
      PRIMARY KEY (todo_item_id, tag_id)
    );
  `)
}

export const truncate = async (): Promise<void> => {
  await getPool().query('TRUNCATE todo_items_tags, sub_tasks, tags, todo_items RESTART IDENTITY CASCADE')
}

export const refresh = async (): Promise<void> => {
  await createTables()
  await truncate()

  await getPool().query(`
    INSERT INTO todo_items (title, completed, priority) VALUES
      ('Create Nest App', TRUE, 1),
      ('Create Entity', FALSE, 2),
      ('Create Entity Service', FALSE, 3),
      ('Add Todo Item Resolver', FALSE, 4),
      ('How to create item With Sub Tasks', FALSE, 5);
  `)
  await getPool().query(`
    INSERT INTO sub_tasks (title, completed, todo_item_id)
      SELECT title || ' - Sub Task 1', TRUE, id FROM todo_items;
    INSERT INTO sub_tasks (title, completed, todo_item_id)
      SELECT title || ' - Sub Task 2', FALSE, id FROM todo_items;
    INSERT INTO sub_tasks (title, completed, todo_item_id)
      SELECT title || ' - Sub Task 3', FALSE, id FROM todo_items;
  `)
  await getPool().query(`
    INSERT INTO tags (name) VALUES ('Home'), ('Urgent'), ('Work');
    INSERT INTO todo_items_tags (todo_item_id, tag_id) VALUES (1, 1), (1, 2), (2, 3);
  `)
}

export const closePool = async (): Promise<void> => {
  await pool?.end()
  pool = undefined
}
