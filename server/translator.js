import { WebSocket } from 'ws'

const CHUNK_MS = 100
const SILENCE = Buffer.alloc(3200) // 100 ms of 16-bit mono at 16 kHz
const SILENCE_AFTER_MS = 300
const MAX_WAITING_CHUNKS = 50 // 5 seconds of speech kept while Gemini connects
const HEALTHY_AFTER_MS = 30_000
const QUIET_LEVEL = 150 // out of 32767
const LONGEST_PAUSE_MS = 500
const VOICE_BYTES_PER_MS = 48 // 16-bit mono at 24 kHz

// Translates one side's speech into the other side's language, for as long as a call lasts.
export class Translator {
  #settings
  #limits
  #language
  #handlers
  #current = null // the connection that receives speech
  #pending = null // the connection being set up
  #open = new Set() // every connection not yet closed
  #waiting = [] // speech that arrived with no connection ready
  #lastSpeechAt = 0
  #silenceTimer
  #retryTimer
  #failures = 0 // in a row
  #quietMs = Infinity // since Gemini last sent something audible
  #stopped = false

  // handlers: onAudio(pcm), onHeard(text), onTranslated(text), onTurnEnd(),
  // onInterrupted(), onRestored(), onFailed(), log(entry)
  constructor(settings, limits, language, handlers) {
    this.#settings = settings
    this.#limits = limits
    this.#language = language
    this.#handlers = handlers
    this.#connect()
    this.#silenceTimer = setInterval(() => this.#fillSilence(), CHUNK_MS)
  }

  hear(pcm) {
    this.#lastSpeechAt = Date.now()
    if (this.#current) return this.#sendAudio(pcm)
    this.#waiting.push(pcm)
    if (this.#waiting.length > MAX_WAITING_CHUNKS) this.#waiting.shift()
  }

  // Asks Gemini to translate what it has without waiting for a pause.
  finishSentence() {
    if (this.#current) send(this.#current, { realtimeInput: { audioStreamEnd: true } })
  }

  stop() {
    this.#stopped = true
    this.#current = null
    clearInterval(this.#silenceTimer)
    clearTimeout(this.#retryTimer)
    for (const socket of this.#open) socket.close(1000)
  }

  #connect() {
    if (this.#pending) return
    const { url, apiKey, model } = this.#settings
    const socket = new WebSocket(`${url}?key=${encodeURIComponent(apiKey)}`)
    let readyAt = null
    let problem = ''
    this.#pending = socket
    const setupTimer = setTimeout(() => {
      problem = 'setup timed out'
      socket.terminate()
    }, this.#limits.setupMs)
    this.#open.add(socket)
    socket.on('error', (error) => (problem ||= error.message)) // always followed by 'close'
    socket.on('open', () =>
      send(socket, {
        setup: {
          model: `models/${model}`,
          generationConfig: {
            responseModalities: ['AUDIO'],
            translationConfig: {
              targetLanguageCode: this.#language,
              echoTargetLanguage: true, // pass through speech already in this language
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
      }),
    )
    socket.on('message', (data) => {
      if (this.#stopped) return
      const message = JSON.parse(data)
      if (message.setupComplete) {
        readyAt = Date.now()
        clearTimeout(setupTimer)
        this.#use(socket)
      }
      if (message.serverContent) {
        this.#failures = 0
        this.#deliver(message.serverContent)
      }
      if (message.goAway && this.#current === socket) this.#connect()
    })
    socket.on('close', (code, reason) => {
      this.#open.delete(socket)
      clearTimeout(setupTimer)
      if (this.#pending === socket) this.#pending = null
      if (this.#stopped) return
      const replaced = readyAt && this.#current !== socket
      if (replaced) return
      this.#handlers.log({ event: 'gemini-closed', code, reason: String(reason) || problem })
      if (readyAt && Date.now() - readyAt > HEALTHY_AFTER_MS) this.#failures = 0
      if (this.#current === socket) this.#current = null
      if (!this.#current && !this.#pending) this.#retry()
    })
  }

  #retry() {
    this.#failures += 1
    if (this.#failures > this.#limits.retries) return this.#handlers.onFailed()
    if (this.#failures > 1) this.#handlers.onInterrupted() // one quick reconnect goes unnoticed
    const delay = this.#limits.retryDelayMs * 2 ** (this.#failures - 1)
    clearTimeout(this.#retryTimer)
    this.#retryTimer = setTimeout(() => this.#connect(), delay)
  }

  #use(socket) {
    const old = this.#current
    this.#current = socket
    this.#pending = null
    if (old) {
      // Let the old connection finish its sentence before closing it.
      send(old, { realtimeInput: { audioStreamEnd: true } })
      setTimeout(() => old.close(1000), this.#limits.drainMs).unref()
    }
    this.#handlers.onRestored()
    for (const pcm of this.#waiting.splice(0)) this.#sendAudio(pcm)
  }

  #deliver({ inputTranscription, outputTranscription, modelTurn, turnComplete }) {
    if (inputTranscription?.text) this.#handlers.onHeard(inputTranscription.text)
    if (outputTranscription?.text) this.#handlers.onTranslated(outputTranscription.text)
    for (const { inlineData } of modelTurn?.parts ?? []) {
      if (!inlineData?.data) continue
      const pcm = Buffer.from(inlineData.data, 'base64')
      if (this.#worthPlaying(pcm)) this.#handlers.onAudio(pcm)
    }
    if (turnComplete) this.#handlers.onTurnEnd()
  }

  // Gemini streams silence between sentences. Passing it on would look like an endless
  // translation, and the listener's microphone is paused while a translation plays.
  #worthPlaying(pcm) {
    this.#quietMs = isQuiet(pcm) ? this.#quietMs + pcm.length / VOICE_BYTES_PER_MS : 0
    return this.#quietMs <= LONGEST_PAUSE_MS
  }

  // Gemini drops a connection that hears nothing for two minutes, and needs a
  // pause after the last word to finish a sentence.
  #fillSilence() {
    if (this.#current && Date.now() - this.#lastSpeechAt >= SILENCE_AFTER_MS) {
      this.#sendAudio(SILENCE)
    }
  }

  #sendAudio(pcm) {
    send(this.#current, {
      realtimeInput: {
        audio: { data: pcm.toString('base64'), mimeType: 'audio/pcm;rate=16000' },
      },
    })
  }
}

function isQuiet(pcm) {
  for (let i = 0; i + 1 < pcm.length; i += 2) {
    if (Math.abs(pcm.readInt16LE(i)) > QUIET_LEVEL) return false
  }
  return true
}

function send(socket, message) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
}
