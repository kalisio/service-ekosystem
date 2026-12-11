import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, beforeAll, afterAll, afterEach, expect, vi } from 'vitest'
import { startServer, stopServer } from './helpers.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const packageInfo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json')))

describe('kross:healthcheck', () => {
  let server, baseUrl

  beforeAll(async () => {
    ({ server, baseUrl } = await startServer())
  })

  afterAll(async () => {
    await stopServer(server)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('returns service name and version', async () => {
    const response = await fetch(`${baseUrl}/healthcheck`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ name: 'service-kross', version: packageInfo.version })
  })

  it('allows to override the version', async () => {
    vi.stubEnv('VERSION', '1.2.3-custom')
    const body = await (await fetch(`${baseUrl}/healthcheck`)).json()
    expect(body.version).toBe('1.2.3-custom')
  })

  it('includes build number when set', async () => {
    vi.stubEnv('BUILD_NUMBER', '42')
    const body = await (await fetch(`${baseUrl}/healthcheck`)).json()
    expect(body.buildNumber).toBe('42')
  })

  it('returns not found on unknown routes', async () => {
    const response = await fetch(`${baseUrl}/unknown`)
    expect(response.status).toBe(404)
  })
})
