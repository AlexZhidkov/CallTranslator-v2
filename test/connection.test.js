import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LINKS, sleep, startApp, waitFor } from './helpers.js'

test('a dropped side can return to the same call and transcript', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  const intoEnglish = await app.gemini.into('en')
  intoEnglish.heardText('Привет')
  await waitFor(() => ru.transcript().length, 'the first message')

  ru.drop()
  await en.isIn('reconnecting')
  const back = await app.join(LINKS.family.ru, { resume: true })
  await back.isIn('active')
  await en.isIn('active')
  assert.deepEqual(back.transcript(), [{ mine: true, text: 'Привет' }])

  back.speak(11)
  await waitFor(() => intoEnglish.heard(11), 'speech after returning')
})

test('a phone that freezes without disconnecting counts as dropped', async (t) => {
  const app = await startApp(t, { heartbeatMs: 20 })
  const { ru, en } = await app.startCall()
  ru.socket.pause()
  await en.isIn('reconnecting')
})

test('phones get a regular sign of life so they can notice a frozen connection', async (t) => {
  const app = await startApp(t, { heartbeatMs: 20 })
  const ru = await app.join(LINKS.family.ru)
  await waitFor(() => ru.all('tick').length >= 2, 'ticks')
})

test('the call ends if a dropped side does not return', async (t) => {
  const app = await startApp(t, { rejoinMs: 40 })
  const { ru, en } = await app.startCall()
  ru.drop()
  assert.equal((await en.receives('ended')).reason, 'other-left')
  await waitFor(() => app.gemini.open().length === 0, 'Gemini connections to close')
})

test('a side returning in time is not cut off later', async (t) => {
  const app = await startApp(t, { rejoinMs: 60 })
  const { ru, en } = await app.startCall()
  ru.drop()
  await en.isIn('reconnecting')
  const back = await app.join(LINKS.family.ru, { resume: true })
  await back.isIn('active')
  await sleep(100)
  assert.equal(en.last('ended'), undefined)
})

test('returning after the call has ended says so instead of starting a new one', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  ru.drop()
  await en.isIn('reconnecting')
  en.send({ type: 'end' })
  await en.receives('ended')
  const back = await app.join(LINKS.family.ru, { resume: true })
  assert.equal((await back.receives('ended')).reason, 'over')
})

test('the transcript is gone in the next call', async (t) => {
  const app = await startApp(t)
  const first = await app.startCall()
  ;(await app.gemini.into('en')).heardText('Привет')
  await waitFor(() => first.ru.transcript().length, 'the message')
  first.ru.send({ type: 'end' })
  await first.en.receives('ended')
  const second = await app.startCall()
  assert.deepEqual(second.ru.transcript(), [])
})

test('leaving while waiting does not leave a call behind', async (t) => {
  const app = await startApp(t)
  const ru = await app.join(LINKS.family.ru)
  await ru.isIn('waiting')
  ru.drop()
  await sleep(30)
  const en = await app.join(LINKS.family.en)
  await en.isIn('waiting')
})

test('a call ends at its time limit', async (t) => {
  const app = await startApp(t, { callMs: 60 })
  const { ru, en } = await app.startCall()
  assert.equal((await ru.receives('ended')).reason, 'time-limit')
  assert.equal((await en.receives('ended')).reason, 'time-limit')
})

test('a call ends when nobody has spoken for a while', async (t) => {
  const app = await startApp(t, { quietMs: 150 })
  const { en } = await app.startCall()
  const intoEnglish = await app.gemini.into('en')
  for (let i = 0; i < 5; i++) {
    await sleep(50)
    intoEnglish.heardText('Привет ')
  }
  assert.equal(en.last('ended'), undefined, 'speech should keep the call going')
  assert.equal((await en.receives('ended')).reason, 'quiet')
})

test('a side is not left waiting forever', async (t) => {
  const app = await startApp(t, { waitingMs: 40 })
  const ru = await app.join(LINKS.family.ru)
  assert.equal((await ru.receives('ended')).reason, 'waited-too-long')
})

test('a connection that never shows a link is closed', async (t) => {
  const app = await startApp(t, { joinMs: 30 })
  const stranger = await app.connect()
  await waitFor(() => stranger.closed, 'the connection to close')
})

test('a dropped phone does not take the call back from the one that replaced it', async (t) => {
  const app = await startApp(t)
  const first = await app.join(LINKS.family.ru, { phone: 'first' })
  const en = await app.join(LINKS.family.en, { phone: 'en' })
  await en.isIn('active')
  first.drop()
  await en.isIn('reconnecting')
  const second = await app.join(LINKS.family.ru, { phone: 'second' })
  await second.isIn('active')

  const retry = await app.join(LINKS.family.ru, { phone: 'first', resume: true })
  assert.equal((await retry.receives('ended')).reason, 'moved')
  assert.equal(second.last('ended'), undefined)

  second.drop()
  await en.isIn('reconnecting')
  const back = await app.join(LINKS.family.ru, { phone: 'second', resume: true })
  await back.isIn('active')
})

test('one side dropping does not give the other side more time to return', async (t) => {
  const app = await startApp(t, { rejoinMs: 150 })
  const { ru, en } = await app.startCall()
  ru.drop()
  const droppedAt = Date.now()
  await en.isIn('reconnecting')
  await sleep(100)
  en.drop()
  await waitFor(() => app.logs.some((e) => e.event === 'call-ended'), 'the call to end')
  assert.ok(Date.now() - droppedAt < 230)
})
