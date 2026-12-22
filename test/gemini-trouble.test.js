import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LINKS, sleep, startApp, waitFor } from './helpers.js'

test('the call carries on when Gemini drops a connection', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  const first = await app.gemini.into('en')
  first.socket.close(1011)
  await waitFor(() => first.socket.readyState === first.socket.CLOSED, 'the drop')
  ru.speak(11)
  const replacement = await app.gemini.into('en')
  await waitFor(() => replacement.heard(11), 'speech on the replacement')
  replacement.say(Buffer.from('still-here'))
  await waitFor(() => en.audio.length, 'translation after the drop')
})

test('a disconnect notice is handled before the connection closes', async (t) => {
  const app = await startApp(t, { drainMs: 60 })
  const { ru, en } = await app.startCall()
  const old = await app.gemini.into('en')
  old.send({ goAway: { timeLeft: '50s' } })
  const replacement = await waitFor(
    () => app.gemini.open().find((c) => c.ready && c.language === 'en' && c !== old),
    'a replacement',
  )
  old.say(Buffer.from('last-words-of-old'))
  await waitFor(() => en.audio.length, 'the end of the sentence from the old connection')
  ru.speak(11)
  await waitFor(() => replacement.heard(11), 'speech on the replacement')
  assert.equal(old.heard(11), false)
  await waitFor(() => old.socket.readyState === old.socket.CLOSED, 'the old connection to close')
  assert.equal(app.gemini.open().length, 2)
})

test('both sides are told when translation is interrupted and when it is back', async (t) => {
  const app = await startApp(t, { retryDelayMs: 20 })
  const { ru, en } = await app.startCall()
  await app.gemini.into('en')
  await app.gemini.into('ru')
  app.gemini.refusing = true
  for (const connection of app.gemini.open()) connection.socket.close(1011)
  await ru.receives('translation', (m) => m.working === false)
  await en.receives('translation', (m) => m.working === false)
  app.gemini.refusing = false
  await waitFor(() => ru.last('translation').working, 'the Russian side to hear it is back')
  await waitFor(() => en.last('translation').working, 'the English side to hear it is back')
})

test('the call ends with an explanation when translation cannot be restored', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  await app.gemini.into('en')
  app.gemini.refusing = true
  for (const connection of app.gemini.open()) connection.socket.close(1011)
  assert.equal((await ru.receives('ended')).reason, 'translation-failed')
  assert.equal((await en.receives('ended')).reason, 'translation-failed')
  const attempts = app.logs.filter((entry) => entry.event === 'gemini-closed').length
  await sleep(50)
  assert.equal(app.logs.filter((entry) => entry.event === 'gemini-closed').length, attempts)
})

test('a phone joining during an interruption is told about it', async (t) => {
  const app = await startApp(t, { retryDelayMs: 200 })
  const { ru } = await app.startCall()
  const intoEnglish = await app.gemini.into('en')
  app.gemini.refusing = true
  intoEnglish.socket.close(1011)
  await ru.receives('translation', (m) => m.working === false)
  const second = await app.join(LINKS.family.ru)
  await second.receives('translation', (m) => m.working === false)
})

test('logs explain the call without speech, transcripts or secrets', async (t) => {
  const app = await startApp(t)
  const stranger = await app.join('stranger-secret'.padEnd(43, 'z'))
  await stranger.receives('ended')
  const { ru, en } = await app.startCall()
  const intoEnglish = await app.gemini.into('en')
  intoEnglish.heardText('Секретное слово')
  intoEnglish.translatedText('Secret word')
  await waitFor(() => en.transcript().length, 'the message')
  intoEnglish.socket.close(1011, 'RESOURCE_EXHAUSTED')
  await waitFor(() => app.logs.some((e) => e.event === 'gemini-closed'), 'the log entry')
  ru.send({ type: 'end' })
  await en.receives('ended')

  const find = (event) => app.logs.find((entry) => entry.event === event)
  assert.equal(find('gemini-closed').reason, 'RESOURCE_EXHAUSTED')
  assert.equal(find('call-started').line, 'family')
  assert.equal(find('call-ended').reason, 'hung-up')
  assert.ok(find('link-rejected'))
  const text = JSON.stringify(app.logs)
  for (const hidden of [
    'Секретное', 'Secret word', 'stranger-secret', 'test-gemini-key',
    LINKS.family.ru, LINKS.family.en,
  ]) {
    assert.equal(text.includes(hidden), false, `logs contain "${hidden}"`)
  }
})

test('a Gemini connection that never becomes ready counts as a failure', async (t) => {
  const app = await startApp(t, { setupMs: 20 })
  app.gemini.ignoring = true
  const { ru } = await app.startCall()
  await ru.receives('translation', (m) => m.working === false)
  assert.equal((await ru.receives('ended')).reason, 'translation-failed')
})

test('repeated disconnect notices do not pile up connections', async (t) => {
  const app = await startApp(t, { drainMs: 20 })
  await app.startCall()
  await app.gemini.into('ru')
  const old = await app.gemini.into('en')
  old.send({ goAway: { timeLeft: '50s' } })
  old.send({ goAway: { timeLeft: '40s' } })
  old.socket.close(1011)
  await sleep(150)
  assert.equal(app.gemini.open().length, 2)
  assert.equal(app.gemini.connections.length, 3)
})

test('logs say why Gemini could not be reached', async (t) => {
  const { createServer } = await import('node:http')
  const refusing = createServer().on('upgrade', (_, socket) =>
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'),
  )
  await new Promise((resolve) => refusing.listen(0, '127.0.0.1', resolve))
  t.after(() => refusing.close())
  const app = await startApp(t, {}, { GEMINI_URL: `ws://127.0.0.1:${refusing.address().port}` })
  await app.startCall()
  const entry = await waitFor(() => app.logs.find((e) => e.event === 'gemini-closed'), 'the log')
  assert.match(entry.reason, /403/)
  assert.equal(JSON.stringify(app.logs).includes('test-gemini-key'), false)
})
