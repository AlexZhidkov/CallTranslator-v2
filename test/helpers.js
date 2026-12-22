import { WebSocket, WebSocketServer } from 'ws'
import { loadConfig } from '../server/config.js'
import { startServer } from '../server/server.js'

export const LINKS = {
  family: { ru: 'family-ru-'.padEnd(43, 'a'), en: 'family-en-'.padEnd(43, 'b') },
  friends: { ru: 'friends-ru-'.padEnd(43, 'c'), en: 'friends-en-'.padEnd(43, 'd') },
}

export async function waitFor(check, what = 'condition', timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const result = check()
    if (result) return result
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await sleep(5)
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// 100 ms of a microphone, as a constant non-zero level so tests can tell it from silence.
export const speech = (level = 7) => Buffer.from(new Int16Array(1600).fill(level).buffer)

// A local stand-in for Gemini Live Translate that speaks the same protocol.
async function startFakeGemini() {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise((resolve) => wss.once('listening', resolve))
  const fake = {
    connections: [],
    refusing: false,
    ignoring: false, // accepts connections but never becomes ready
    url: `ws://127.0.0.1:${wss.address().port}`,
    open: () => fake.connections.filter((c) => c.socket.readyState === WebSocket.OPEN),
    // The connection translating INTO the given language.
    into: (language) =>
      waitFor(
        () => fake.open().findLast((c) => c.ready && c.language === language),
        `Gemini connection into ${language}`,
      ),
    stop: () => {
      for (const client of wss.clients) client.terminate()
      return new Promise((resolve) => wss.close(resolve))
    },
  }
  wss.on('connection', (socket) => {
    if (fake.refusing) return socket.close(1011, 'RESOURCE_EXHAUSTED')
    const connection = {
      socket,
      audio: [],
      streamEnds: 0,
      heard: (level) => connection.audio.some((chunk) => chunk.readInt16LE(0) === level),
      send: (message) => socket.send(Buffer.from(JSON.stringify(message))),
      say: (pcm) =>
        connection.send({
          serverContent: {
            modelTurn: {
              parts: [
                { inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm.toString('base64') } },
              ],
            },
          },
        }),
      heardText: (text) => connection.send({ serverContent: { inputTranscription: { text } } }),
      translatedText: (text) =>
        connection.send({ serverContent: { outputTranscription: { text } } }),
      turnComplete: () => connection.send({ serverContent: { turnComplete: true } }),
    }
    fake.connections.push(connection)
    socket.on('message', (data) => {
      const message = JSON.parse(data)
      if (message.setup) {
        connection.setup = message.setup
        connection.language =
          message.setup.generationConfig.translationConfig.targetLanguageCode
        if (fake.ignoring) return
        connection.ready = true
        connection.send({ setupComplete: {} })
      }
      if (message.realtimeInput?.audio) {
        connection.audio.push(Buffer.from(message.realtimeInput.audio.data, 'base64'))
      }
      if (message.realtimeInput?.audioStreamEnd) connection.streamEnds += 1
    })
  })
  return fake
}

// A pretend phone.
function openPhone(url) {
  const socket = new WebSocket(url)
  const phone = {
    socket,
    messages: [],
    audio: [],
    closed: false,
    send: (message) => socket.send(JSON.stringify(message)),
    speak: (level) => socket.send(speech(level)),
    all: (type) => phone.messages.filter((m) => m.type === type),
    last: (type) => phone.all(type).at(-1),
    receives: (type, matches = () => true) =>
      waitFor(() => phone.messages.find((m) => m.type === type && matches(m)), `"${type}" message`),
    isIn: (state) => waitFor(() => phone.last('state')?.state === state, `state "${state}"`),
    // What the screen would show, oldest first.
    transcript: () => {
      const messages = new Map((phone.last('welcome')?.transcript ?? []).map((m) => [m.id, m]))
      for (const { message } of phone.all('transcript')) messages.set(message.id, message)
      return [...messages.values()].map(({ mine, text }) => ({ mine, text }))
    },
    drop: () => socket.terminate(),
  }
  socket.on('message', (data, isBinary) => {
    if (isBinary) phone.audio.push(data)
    else phone.messages.push(JSON.parse(data))
  })
  socket.on('close', () => (phone.closed = true))
  socket.on('error', () => {})
  return new Promise((resolve, reject) => {
    socket.once('open', () => resolve(phone))
    socket.once('error', reject)
  })
}

// Starts the real server against the fake Gemini. Cleans up when the test ends.
export async function startApp(t, limits = {}, env = {}) {
  const gemini = await startFakeGemini()
  const logs = []
  const config = loadConfig({
    GEMINI_API_KEY: 'test-gemini-key',
    GEMINI_URL: gemini.url,
    LINES: JSON.stringify(
      Object.entries(LINKS).map(([name, { ru, en }]) => ({ name, ru, en })),
    ),
    PORT: '0',
    ...env,
  })
  Object.assign(config.limits, { rejectDelayMs: 5, retryDelayMs: 5 }, limits)
  const server = await startServer(config, { log: (entry) => logs.push(entry) })
  t.after(async () => {
    await server.stop()
    await gemini.stop()
  })
  const wsUrl = `ws://127.0.0.1:${server.port}/call`
  const app = {
    gemini,
    logs,
    httpUrl: `http://127.0.0.1:${server.port}`,
    connect: (path = '/call') => openPhone(wsUrl.replace('/call', path)),
    join: async (secret, extra = {}) => {
      const phone = await openPhone(wsUrl)
      phone.send({ type: 'join', secret, ...extra })
      return phone
    },
    // Both sides of the family line, already talking.
    startCall: async (extra = {}) => {
      const ru = await app.join(LINKS.family.ru)
      await ru.isIn('waiting')
      const en = await app.join(LINKS.family.en, extra)
      await Promise.all([ru.isIn('active'), en.isIn('active')])
      return { ru, en }
    },
  }
  return app
}
