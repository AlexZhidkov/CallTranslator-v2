import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LINKS, speech, startApp, waitFor } from './helpers.js'

const finished = (app) =>
  waitFor(() => app.logs.find((e) => e.event === 'check-finished'), 'the check result')

test('the reachability check sends data both ways and logs the result', async (t) => {
  const app = await startApp(t, { checkMs: 500 })
  const phone = await app.connect('/check')
  phone.send({ type: 'join', secret: LINKS.family.ru, vpn: 'on' })
  await waitFor(() => phone.audio.length >= 2, 'data from the server')
  phone.socket.send(speech())
  phone.send({ type: 'report', receivedBytes: 9600, longestGapMs: 120 })
  await phone.receives('done')

  const result = await finished(app)
  assert.equal(result.completed, true)
  assert.equal(result.line, 'family')
  assert.equal(result.vpn, 'on')
  assert.equal(result.bytesFromPhone, 3200)
  assert.equal(result.bytesPhoneReceived, 9600)
  assert.equal(result.phoneLongestGapMs, 120)
  assert.equal(app.gemini.connections.length, 0)
})

test('a check that is cut off is logged as incomplete', async (t) => {
  const app = await startApp(t, { checkMs: 5000 })
  const phone = await app.connect('/check')
  phone.send({ type: 'join', secret: LINKS.family.ru, vpn: 'off' })
  await waitFor(() => phone.audio.length, 'data from the server')
  phone.drop()
  assert.equal((await finished(app)).completed, false)
})

test('the check needs a private link and does not disturb a call', async (t) => {
  const app = await startApp(t, { checkMs: 100 })
  const { ru, en } = await app.startCall()
  const stranger = await app.connect('/check')
  stranger.send({ type: 'join', secret: 'x'.repeat(43) })
  assert.equal((await stranger.receives('ended')).reason, 'bad-link')
  assert.equal(stranger.audio.length, 0)
  const phone = await app.connect('/check')
  phone.send({ type: 'join', secret: LINKS.family.ru })
  await phone.receives('done')
  assert.equal(ru.closed || en.closed, false)
})
