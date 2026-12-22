import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LINKS, startApp, waitFor } from './helpers.js'

test('a private link tells the phone which side it is and that it is waiting', async (t) => {
  const app = await startApp(t)
  const ru = await app.join(LINKS.family.ru)
  assert.equal((await ru.receives('welcome')).side, 'ru')
  await ru.isIn('waiting')
})

test('the call starts for both sides when the second one joins', async (t) => {
  const app = await startApp(t)
  await app.startCall()
})

test('an unknown link is refused and never reaches Gemini', async (t) => {
  const app = await startApp(t)
  const stranger = await app.join('x'.repeat(43))
  assert.equal((await stranger.receives('ended')).reason, 'bad-link')
  await waitFor(() => stranger.closed, 'the connection to close')
  assert.equal(app.gemini.connections.length, 0)
})

test('nothing can be done before showing a private link', async (t) => {
  const app = await startApp(t)
  const stranger = await app.connect()
  stranger.send({ type: 'mode', mode: 'press-to-talk' })
  assert.equal((await stranger.receives('ended')).reason, 'bad-link')
})

test('malformed messages close that phone only', async (t) => {
  const app = await startApp(t)
  const stranger = await app.connect()
  stranger.socket.send('{not json')
  await waitFor(() => stranger.closed, 'the connection to close')
  const nullSender = await app.connect()
  nullSender.socket.send('null')
  await waitFor(() => nullSender.closed, 'the connection to close')
  await app.startCall()
})

test('two lines are separate calls', async (t) => {
  const app = await startApp(t)
  const familyRu = await app.join(LINKS.family.ru)
  const friendsEn = await app.join(LINKS.friends.en)
  await familyRu.isIn('waiting')
  await friendsEn.isIn('waiting')
})

test('a second phone on the same side takes over the call', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  const secondRu = await app.join(LINKS.family.ru)
  await secondRu.isIn('active')
  assert.equal((await ru.receives('ended')).reason, 'moved')
  await waitFor(() => ru.closed, 'the first phone to be disconnected')
  assert.equal(en.last('state').state, 'active')
  assert.equal(en.closed, false)
})

test('either side can end the call for both', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  ru.send({ type: 'end' })
  assert.equal((await ru.receives('ended')).reason, 'hung-up')
  assert.equal((await en.receives('ended')).reason, 'hung-up')
})

test('a phone that lost the call to another one can no longer affect it', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  const secondRu = await app.join(LINKS.family.ru)
  ru.send({ type: 'end' })
  await waitFor(() => ru.closed, 'the first phone to be disconnected')
  assert.equal(en.last('ended'), undefined)
  assert.equal(secondRu.last('ended'), undefined)
})

test('repeated wrong links are answered more and more slowly', async (t) => {
  const app = await startApp(t, { rejectDelayMs: 40 })
  const startedAt = Date.now()
  const guesses = await Promise.all([1, 2, 3, 4, 5].map((n) => app.join(`guess-${n}`.padEnd(43))))
  const { ru } = await app.startCall()
  assert.equal(ru.last('ended'), undefined)
  await Promise.all(guesses.map((guess) => guess.receives('ended')))
  assert.ok(Date.now() - startedAt >= 190)
})
