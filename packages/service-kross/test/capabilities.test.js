import { describe, it, beforeAll, afterAll, expect } from 'vitest'
import { createDataDir, removeDataDir, duckdbProviders, startServer, stopServer } from './helpers.js'

describe('kross:capabilities', () => {
  let dataDir, server, baseUrl

  beforeAll(async () => {
    const data = await createDataDir()
    dataDir = data.dataDir;
    ({ server, baseUrl } = await startServer({ providers: duckdbProviders(data.squares) }))
  })

  afterAll(async () => {
    await stopServer(server)
    removeDataDir(dataDir)
  })

  it('lists intersection sources', async () => {
    const response = await fetch(`${baseUrl}/capabilities/intersect`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      sources: [
        {
          name: 'squares',
          schema: {
            $schema: 'https://json-schema.org/draft/2020-12/schema',
            properties: {
              code: {
                type: 'integer'
              },
              name: {
                type: 'string'
              },
              population: {
                type: 'integer'
              }
            },
            title: 'squares.parquet',
            type: 'object'
          }
        },
        {
          name: 'squares-names',
          schema: {
            $schema: 'https://json-schema.org/draft/2020-12/schema',
            properties: {
              code: {
                type: 'integer'
              },
              name: {
                type: 'string'
              },
              population: {
                type: 'integer'
              }
            },
            title: 'squares.parquet',
            type: 'object'
          }
        }
      ]
    })
  })

  it('rejects unsupported operations', async () => {
    const response = await fetch(`${baseUrl}/capabilities/union`)
    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.name).toBe('BadRequest')
    expect(body.message).toBe('Unsupported operation union')
  })
})

describe('kross:capabilities:no-providers', () => {
  let server, baseUrl

  beforeAll(async () => {
    ({ server, baseUrl } = await startServer())
  })

  afterAll(async () => {
    await stopServer(server)
  })

  it('lists no sources', async () => {
    const response = await fetch(`${baseUrl}/capabilities/intersect`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ sources: [] })
  })
})
