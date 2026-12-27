// @vitest-environment happy-dom
import { spawn } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { boundPort } from '../../../api/test/helpers.mjs'
import { api, setRemoteAuth } from '../lib/api.js'
import { finishWorkout } from '../sheets.jsx'
import { useUI } from './useUI.js'
import { DEF, hasData, useStore } from './useStore.js'

const user = { id: 'rejoin-test', name: 'Rejoin test' }
const workout = { id: 'w1', d: '2026-09-01', start: 1000, end: 2000, entries: [] }
const browserUrl = window.location.href
const push = state => api('/api/data', { method: 'PUT', body: JSON.stringify({ state }) })
const ask = () => { throw new Error('Rejoining the same account should not ask to import guest data') }

async function startProfile(onCleanup, state) {
  const dir = await mkdtemp(join(tmpdir(), 'opengym-rejoin-'))
  let child
  onCleanup(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      await new Promise(resolve => { child.once('exit', resolve); child.kill() })
    }
    await rm(dir, { recursive: true, force: true })
  })
  const secret = randomBytes(32).toString('hex')
  await Promise.all([
    writeFile(join(dir, 'secret'), secret),
    writeFile(join(dir, 'db.json'), JSON.stringify({ users: [user] })),
  ])
  child = spawn(process.execPath, ['server.js'], {
    cwd: resolve(dirname(fileURLToPath(import.meta.url)), '../../../api'),
    env: { ...process.env, DATA_DIR: dir, PORT: '0', ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', PLUGIN_ENABLED: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  child.stdout.on('data', chunk => { log += chunk })
  child.stderr.on('data', chunk => { log += chunk })
  const base = `http://127.0.0.1:${await boundPort(child, () => log)}`
  window.happyDOM.setURL(base)
  const payload = `${user.id}:${Date.now() + 60000}:0`
  const token = `${payload}.${createHmac('sha256', secret).update(payload).digest('base64url')}`
  setRemoteAuth(base, token)
  await push({ ...DEF, ...state })
  useStore.setState({ S: structuredClone(DEF), user: null, ready: true })
  const rejoin = async () => {
    setRemoteAuth(base, token)
    const { user: signedIn } = await api('/api/me')
    useStore.getState().setUser(signedIn, { adopt: true })
    return useStore.getState().adoptProfile(ask)
  }
  await rejoin()
  return { rejoin, base }
}

afterEach(() => {
  useStore.getState().setUser(null)
  setRemoteAuth('', null)
  localStorage.clear()
  window.happyDOM.setURL(browserUrl)
})

it('syncs the deletion of the last local workout when the same account signs back in', async ({ onTestFinished }) => {
  const { rejoin } = await startProfile(onTestFinished, { workouts: [workout] })
  const previousRev = (await api('/api/data')).rev
  useStore.getState().setUser(null)
  useStore.getState().update(state => { state.workouts = [] })
  expect(hasData(useStore.getState().S)).toBe(false)

  expect(await rejoin()).toMatchObject({ adopted: true, merged: true })
  expect(useStore.getState().S.workouts).toEqual([])
  const { state, rev } = await api('/api/data')
  expect(rev).toBe(previousRev + 1)
  expect(state.workouts).toEqual([])
  expect(state.deleted.workouts.w1).toBeGreaterThan(0)
})

it('keeps pending settings on an otherwise empty profile after a rejected sync', async ({ onTestFinished }) => {
  const { rejoin, base } = await startProfile(onTestFinished, { restSec: 60 })
  setRemoteAuth(base, null)
  useStore.getState().update(state => { state.restSec = 90 })
  await useStore.getState().pushState()
  expect(hasData(useStore.getState().S)).toBe(false)
  expect(useStore.getState().sync.lastError).toMatchObject({ status: 401 })
  expect(localStorage.getItem('gym_dirty')).toBe('1')

  expect(await rejoin()).toMatchObject({ adopted: true, merged: true })
  expect((await api('/api/data')).state.restSec).toBe(90)
  expect(localStorage.getItem('gym_dirty')).toBeNull()
})

it('adopts a newer server copy without a write when there are no pending local changes', async ({ onTestFinished }) => {
  const { rejoin } = await startProfile(onTestFinished, { restSec: 60 })
  const { state } = await api('/api/data')
  const { rev } = await push({ ...state, restSec: 120 })
  useStore.getState().setUser(null)

  expect(await rejoin()).toMatchObject({ adopted: true, merged: false })
  expect(useStore.getState().S.restSec).toBe(120)
  expect((await api('/api/data')).rev).toBe(rev)
})

it('keeps live sets local while a pending account edit syncs, then uploads the completed session once', async ({ onTestFinished }) => {
  await startProfile(onTestFinished, { workouts: [workout], restSec: 60 })
  const { update, updateActive, pushState } = useStore.getState()
  const rev = (await api('/api/data')).rev
  update(s => {
    s.active = { ...workout, id: 'live', entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: false }] }] }
  })
  updateActive(active => { active.entries[0].sets[0].w = 62.5 })
  expect(useStore.getState().unsyncedChanges().owed).toBe(false)
  update(s => { s.restSec = 90 })
  updateActive(active => { active.entries[0].sets[0].done = true })
  expect(useStore.getState().unsyncedChanges().owed).toBe(true)
  await pushState()
  const during = await api('/api/data')
  expect(during.rev).toBe(rev + 1)
  expect(during.state.restSec).toBe(90)
  expect(during.state.active).toBeUndefined()
  expect(during.state.workouts).toHaveLength(1)
  expect(JSON.parse(localStorage.getItem('gym_state_v1')).active.entries[0].sets[0]).toMatchObject({ w: 62.5, done: true })

  finishWorkout()
  useUI.getState().closeAll()
  await pushState()
  const finished = await api('/api/data')
  expect(finished.rev).toBe(rev + 2)
  expect(finished.state.workouts.map(w => w.id)).toEqual(['w1', 'live'])
  expect(finished.state.workouts[1].entries[0].sets[0]).toMatchObject({ w: 62.5, done: true })
})
