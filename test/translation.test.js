import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LINKS, sleep, startApp, waitFor } from './helpers.js'

test('each side is heard by the other in the other language', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  const intoEnglish = await app.gemini.into('en')
  const intoRussian = await app.gemini.into('ru')

  ru.speak(11)
  await waitFor(() => intoEnglish.heard(11), 'Russian speech to be sent for translation')
  assert.equal(intoRussian.heard(11), false)
  intoEnglish.say(Buffer.from('english-audio!'))
  await waitFor(() => en.audio.length, 'English audio')
  assert.equal(en.audio[0].toString(), 'english-audio!')
  assert.equal(ru.audio.length, 0)

  en.speak(22)
  await waitFor(() => intoRussian.heard(22), 'English speech to be sent for translation')
  assert.equal(intoEnglish.heard(22), false)
  intoRussian.say(Buffer.from('russian-audio!'))
  await waitFor(() => ru.audio.length, 'Russian audio')
  assert.equal(ru.audio[0].toString(), 'russian-audio!')
  assert.equal(en.audio.length, 1)
})

test('speech already in the listener language is passed through', async (t) => {
  const app = await startApp(t)
  await app.startCall()
  for (const language of ['ru', 'en']) {
    const { setup } = await app.gemini.into(language)
    assert.equal(setup.generationConfig.translationConfig.echoTargetLanguage, true)
    assert.equal(setup.model, 'models/gemini-4-live-translate')
  }
})

test('speech from the first moments of a call is not lost', async (t) => {
  const app = await startApp(t)
  const { ru } = await app.startCall()
  ru.speak(11)
  const intoEnglish = await app.gemini.into('en')
  await waitFor(() => intoEnglish.heard(11), 'early speech')
})

test('Gemini is used only while both sides are in a call', async (t) => {
  const app = await startApp(t)
  const ru = await app.join(LINKS.family.ru)
  await ru.isIn('waiting')
  ru.speak(11)
  await sleep(30)
  assert.equal(app.gemini.connections.length, 0)

  await app.join(LINKS.family.en)
  await app.gemini.into('ru')
  await app.gemini.into('en')
  assert.equal(app.gemini.connections.length, 2)

  ru.send({ type: 'end' })
  await waitFor(() => app.gemini.open().length === 0, 'Gemini connections to close')
})

test('a call ending while Gemini is still connecting leaves nothing open', async (t) => {
  const app = await startApp(t)
  const { ru } = await app.startCall()
  ru.send({ type: 'end' })
  await ru.receives('ended')
  await sleep(50)
  assert.equal(app.gemini.open().length, 0)
})

test('Gemini hears silence while a microphone is paused', async (t) => {
  const app = await startApp(t)
  const { ru } = await app.startCall()
  const intoEnglish = await app.gemini.into('en')
  ru.speak(11)
  await waitFor(() => intoEnglish.heard(11), 'speech')
  const before = intoEnglish.audio.length
  await waitFor(() => intoEnglish.audio.length >= before + 3, 'silence after speech')
  assert.ok(intoEnglish.audio.at(-1).every((byte) => byte === 0))
})

test('each side reads the conversation in its own language', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  const intoEnglish = await app.gemini.into('en')
  intoEnglish.heardText('Привет, ')
  intoEnglish.heardText('внучка!')
  intoEnglish.translatedText('Hello, ')
  intoEnglish.translatedText('granddaughter!')
  intoEnglish.turnComplete()
  const intoRussian = await app.gemini.into('ru')
  await waitFor(() => en.transcript()[0]?.text.endsWith('!'), 'the first message')
  intoRussian.heardText('Hi Grandma')
  intoRussian.translatedText('Привет, бабушка')

  await waitFor(() => ru.transcript().length === 2 && en.transcript().length === 2, 'both messages')
  assert.deepEqual(ru.transcript(), [
    { mine: true, text: 'Привет, внучка!' },
    { mine: false, text: 'Привет, бабушка' },
  ])
  assert.deepEqual(en.transcript(), [
    { mine: false, text: 'Hello, granddaughter!' },
    { mine: true, text: 'Hi Grandma' },
  ])
})

test('text that Gemini repeats and extends is not duplicated', async (t) => {
  const app = await startApp(t)
  const { en } = await app.startCall()
  const intoEnglish = await app.gemini.into('en')
  intoEnglish.translatedText('Hello')
  intoEnglish.translatedText('Hello, how are you?')
  await waitFor(() => en.transcript()[0]?.text.endsWith('?'), 'the whole message')
  assert.deepEqual(en.transcript(), [{ mine: false, text: 'Hello, how are you?' }])
})

test('a pause in speech starts a new message', async (t) => {
  const app = await startApp(t, { messageGapMs: 40 })
  const { en } = await app.startCall()
  const intoEnglish = await app.gemini.into('en')
  intoEnglish.translatedText('First thought.')
  await sleep(80)
  intoEnglish.translatedText(' Second thought.')
  await waitFor(() => en.transcript().length === 2, 'two messages')
  assert.deepEqual(
    en.transcript().map((m) => m.text),
    ['First thought.', 'Second thought.'],
  )
})

// Gemini sends sound without a break, in 250 ms pieces, and it is silent between sentences.
const sound = (level) => Buffer.from(new Int16Array(6000).fill(level).buffer)

test('silence between translations is not sent to the listener', async (t) => {
  const app = await startApp(t)
  const { en } = await app.startCall()
  const intoEnglish = await app.gemini.into('en')
  for (let i = 0; i < 10; i++) intoEnglish.say(sound(i % 2 ? 0 : 50))
  intoEnglish.say(sound(3000))
  for (let i = 0; i < 10; i++) intoEnglish.say(sound(0))
  intoEnglish.translatedText('Hello')
  await waitFor(() => en.transcript().length, 'everything before the text')
  assert.equal(en.audio[0].readInt16LE(0), 3000)
  assert.ok(en.audio.length <= 3, `${en.audio.length} pieces were sent`)
})

test('short pauses inside a translation are kept', async (t) => {
  const app = await startApp(t)
  const { en } = await app.startCall()
  const intoEnglish = await app.gemini.into('en')
  for (const level of [3000, 0, 4000]) intoEnglish.say(sound(level))
  await waitFor(() => en.audio.length === 3, 'both words and the pause')
  assert.deepEqual(en.audio.map((pcm) => pcm.readInt16LE(0)), [3000, 0, 4000])
})
