import type { Logger } from 'typeorm'

export interface CapturedQuery {
  query: string
  parameters: unknown[]
}

/**
 * A TypeORM logger recording every executed query with its bound parameters,
 * so tests can assert on the statements that actually ran.
 */
export function createCapturingLogger(queries: CapturedQuery[]): Logger {
  return {
    logQuery: (query: string, parameters?: unknown[]): void => {
      queries.push({ query, parameters: parameters ?? [] })
    },
    logQueryError: (): void => undefined,
    logQuerySlow: (): void => undefined,
    logSchemaBuild: (): void => undefined,
    logMigration: (): void => undefined,
    log: (): void => undefined
  }
}
