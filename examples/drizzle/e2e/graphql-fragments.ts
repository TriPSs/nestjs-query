export const todoItemFields = `
  id
  title
  description
  completed
  priority
`

export const subTaskFields = `
  id
  title
  description
  completed
  todoItemId
`

export const pageInfoField = `
pageInfo{
  hasNextPage
  hasPreviousPage
  startCursor
  endCursor
}
`

export const edgeNodes = (fields: string): string => `
  edges {
    node{
      ${fields}    
    }
    cursor
  }  
  `

export const todoItemAggregateFields = `
count {
  id
  title
  completed
  priority
}
sum {
  id
  priority
}
avg {
  id
  priority
}
min {
  id
  priority
}
max {
  id
  priority
}
`

export const subTaskAggregateFields = `
count {
  id
  title
  todoItemId
}
`
