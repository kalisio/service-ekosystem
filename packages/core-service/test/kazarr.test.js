import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { describe, it, beforeAll, afterAll, expect } from 'vitest'
import {
  createKazarrProvider
} from '../src/providers/kazarr.js'

describe('core-service:providers:kazarr', () => {
  let dataDir, provider

  beforeAll(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-service-duckdb-'))
    provider = await createKazarrProvider({
      config: {}
    })
  })

  afterAll(async () => {
    if (provider) await provider.close()
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true })
  })

  it('returns null without configuration', async () => {
    expect(await createKazarrProvider({})).toBeNull()
  })

  it('creates a kazarr provider with a minimal configuration', async () => {
    const minimal = await createKazarrProvider({ config: {} })
    expect(minimal).toBeTruthy()
    expect(minimal.capabilities({ operation: 'forward' })).toEqual([])
    await minimal.close()
  })

  it('creates a kazarr provider', () => {
    expect(provider).toBeTruthy()
    expect(provider.name).toBe('Kazarr')
  })
})
