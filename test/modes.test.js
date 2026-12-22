import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LINKS, sleep, startApp, waitFor } from './helpers.js'

const PRESS = { mode: 'press-to-talk' }

test('a call is hands-free unless the English side last used press-to-talk', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  assert.equal(ru.last('mode').mode, 'hands-free')
  assert.equal(en.last('mode').mode, 'hands-free')
  en.send({ type: 'end' })
  await ru.receives('ended')

  const next = await app.startCall(PRESS)
  await next.ru.receives('mode', (m) => m.mode === 'press-to-talk')
  await next.en.receives('mode', (m) => m.mode === 'press-to-talk')
})

test('the English side can switch both sides during a call', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  en.send({ type: 'mode', mode: 'press-to-talk' })
  await ru.receives('mode', (m) => m.mode === 'press-to-talk')
  await en.receives('mode', (m) => m.mode === 'press-to-talk')
})

test('the Russian side cannot change or choose the mode', async (t) => {
  const app = await startApp(t)
  const ru = await app.join(LINKS.family.ru, PRESS)
  const en = await app.join(LINKS.family.en)
  await en.isIn('active')
  ru.send({ type: 'mode', mode: 'press-to-talk' })
  await sleep(30)
  assert.ok(en.all('mode').every((m) => m.mode === 'hands-free'))
})

test('an unknown mode is ignored', async (t) => {
  const app = await startApp(t)
  const { en } = await app.startCall()
  en.send({ type: 'mode', mode: 'shouting' })
  await sleep(30)
  assert.equal(en.last('mode').mode, 'hands-free')
})

test('in press-to-talk a side is heard only while it has chosen to speak', async (t) => {
  const app = await startApp(t)
  const { ru } = await app.startCall(PRESS)
  const intoEnglish = await app.gemini.into('en')
  ru.speak(11)
  ru.send({ type: 'speak' })
  ru.speak(22)
  ru.send({ type: 'stop' })
  ru.speak(33)
  await waitFor(() => intoEnglish.streamEnds === 1, 'the end of speech')
  await sleep(30)
  assert.equal(intoEnglish.heard(11), false)
  assert.equal(intoEnglish.heard(22), true)
  assert.equal(intoEnglish.heard(33), false)
})

test('the last sentence still arrives after the speaker has finished', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall(PRESS)
  const intoEnglish = await app.gemini.into('en')
  ru.send({ type: 'speak' })
  ru.speak(22)
  ru.send({ type: 'stop' })
  await waitFor(() => intoEnglish.streamEnds === 1, 'the end of speech')
  intoEnglish.say(Buffer.from('last-words'))
  await waitFor(() => en.audio.length, 'the last words')
})

test('switching to press-to-talk mid-sentence stops listening', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  const intoEnglish = await app.gemini.into('en')
  en.send({ type: 'mode', mode: 'press-to-talk' })
  await ru.receives('mode', (m) => m.mode === 'press-to-talk')
  ru.speak(44)
  await sleep(30)
  assert.equal(intoEnglish.heard(44), false)
})

test('choosing the current mode again does not cut off whoever is speaking', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall(PRESS)
  const intoEnglish = await app.gemini.into('en')
  ru.send({ type: 'speak' })
  ru.speak(11)
  await waitFor(() => intoEnglish.heard(11), 'speech')
  const before = ru.all('mode').length
  en.send({ type: 'mode', mode: 'press-to-talk' })
  await waitFor(() => ru.all('mode').length > before, 'the mode message')
  ru.speak(22)
  await waitFor(() => intoEnglish.heard(22), 'speech after the same mode was chosen')
})
