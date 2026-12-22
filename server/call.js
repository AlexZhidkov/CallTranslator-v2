import { Transcript } from './transcript.js'
import { Translator } from './translator.js'

const SIDES = ['ru', 'en']
const MODES = ['hands-free', 'press-to-talk']
export const otherSide = (side) => (side === 'ru' ? 'en' : 'ru')

// One call on one line. It exists from the first side joining until it ends.
export class Call {
  #onEnd
  #log
  #gemini
  #limits
  #state = 'waiting'
  #mode = 'hands-free'
  #speaking = { ru: false, en: false } // only matters in press-to-talk
  #phones = { ru: null, en: null }
  #transcripts
  #translators = {} // by the side that is speaking
  #interrupted = new Set() // speakers whose translation is not working
  #timers = {} // each one ends the call, named by the reason it gives

  constructor({ gemini, limits, onEnd, log }) {
    this.#gemini = gemini
    this.#limits = limits
    this.#onEnd = onEnd
    this.#log = log
    this.#transcripts = bySide(
      (side) =>
        new Transcript({
          gapMs: limits.messageGapMs,
          onChange: (message) => this.#phones[side]?.send({ type: 'transcript', message }),
        }),
    )
    this.#endAfter(limits.waitingMs, 'waited-too-long')
  }

  // preferredMode is the mode last used on the phone that is joining.
  join(side, phone, preferredMode) {
    this.#phones[side]?.end('moved')
    this.#phones[side] = phone
    this.#speaking[side] = false
    if (this.#phones[otherSide(side)]) this.#cancelEnd('other-left')
    phone.send({ type: 'welcome', side, transcript: this.#transcripts[side].messages })
    if (this.#state === 'waiting') this.#setMode(side, preferredMode)
    if (this.#state === 'waiting' && this.#phones[otherSide(side)]) this.#start()
    this.#sendToBoth({ type: 'mode', mode: this.#mode })
    this.#sendState()
    if (this.#interrupted.size) this.#sendTranslationStatus()
    this.#log({ event: 'side-joined', side })
  }

  // The phone's connection was lost. The call keeps its place for a while.
  leave(side, phone) {
    if (this.#state === 'ended') return
    if (this.#phones[side] !== phone) return // another phone has taken over
    this.#phones[side] = null
    this.#log({ event: 'side-dropped', side })
    if (this.#state === 'waiting') return this.end('other-left')
    if (this.#speaking[side]) this.#stopSpeaking(side)
    this.#endAfter(this.#limits.rejoinMs, 'other-left')
    this.#sendState()
  }

  receive(side, message) {
    switch (message.type) {
      case 'speak':
        this.#speaking[side] = true
        break
      case 'stop':
        this.#stopSpeaking(side)
        break
      case 'mode':
        this.#setMode(side, message.mode)
        this.#sendToBoth({ type: 'mode', mode: this.#mode })
        break
      case 'end':
        this.end('hung-up')
    }
  }

  hear(side, pcm) {
    if (this.#mode === 'press-to-talk' && !this.#speaking[side]) return
    this.#translators[side]?.hear(pcm)
  }

  end(reason) {
    if (this.#state === 'ended') return
    this.#state = 'ended'
    for (const timer of Object.values(this.#timers)) clearTimeout(timer)
    for (const side of SIDES) {
      this.#translators[side]?.stop()
      this.#phones[side]?.end(reason)
    }
    this.#log({ event: 'call-ended', reason })
    this.#onEnd()
  }

  #start() {
    this.#state = 'active'
    this.#cancelEnd('waited-too-long')
    this.#endAfter(this.#limits.callMs, 'time-limit')
    this.#endAfter(this.#limits.quietMs, 'quiet')
    this.#log({ event: 'call-started', mode: this.#mode })
    this.#translators = bySide((speaker) => this.#translate(speaker, otherSide(speaker)))
  }

  #translate(speaker, listener) {
    return new Translator(this.#gemini, this.#limits, listener, {
      onAudio: (pcm) => this.#phones[listener]?.sendAudio(pcm),
      onHeard: (text) => {
        this.#timers.quiet.refresh()
        this.#transcripts[speaker].add('mine', text)
      },
      onTranslated: (text) => {
        this.#timers.quiet.refresh()
        this.#transcripts[listener].add('theirs', text)
      },
      onTurnEnd: () => {
        this.#transcripts[speaker].finish('mine')
        this.#transcripts[listener].finish('theirs')
      },
      onInterrupted: () => {
        this.#interrupted.add(speaker)
        this.#sendTranslationStatus()
      },
      onRestored: () => {
        if (this.#interrupted.delete(speaker)) this.#sendTranslationStatus()
      },
      onFailed: () => this.end('translation-failed'),
      log: (entry) => this.#log({ ...entry, speaker }),
    })
  }

  #sendTranslationStatus() {
    this.#sendToBoth({ type: 'translation', working: this.#interrupted.size === 0 })
  }

  #stopSpeaking(side) {
    this.#speaking[side] = false
    this.#translators[side]?.finishSentence()
  }

  #endAfter(ms, reason) {
    this.#cancelEnd(reason)
    this.#timers[reason] = setTimeout(() => this.end(reason), ms)
  }

  #cancelEnd(reason) {
    clearTimeout(this.#timers[reason])
  }

  // Only the English side chooses the mode.
  #setMode(side, mode) {
    if (side !== 'en' || !MODES.includes(mode)) return
    this.#mode = mode
    this.#speaking = { ru: false, en: false }
  }

  #sendState() {
    for (const side of SIDES) {
      const alone = this.#state === 'active' && !this.#phones[otherSide(side)]
      this.#phones[side]?.send({ type: 'state', state: alone ? 'reconnecting' : this.#state })
    }
  }

  #sendToBoth(message) {
    for (const side of SIDES) this.#phones[side]?.send(message)
  }
}

const bySide = (create) => ({ ru: create('ru'), en: create('en') })
