const LONG_MESSAGE = 240
const SENTENCE_END = /[.!?…]["»”)]?\s*$/

// The conversation as one side reads it: its own words, and the other side's translated.
// Gemini sends text in fragments, which are gathered into messages.
export class Transcript {
  #messages = []
  #current = { mine: null, theirs: null }
  #gapMs
  #onChange

  constructor({ gapMs, onChange }) {
    this.#gapMs = gapMs
    this.#onChange = onChange
  }

  get messages() {
    return this.#messages
  }

  add(who, text) {
    let open = this.#current[who]
    if (!open || Date.now() - open.updatedAt > this.#gapMs) {
      if (!text.trim()) return
      open = { message: { id: this.#messages.length, mine: who === 'mine', text: '' } }
      this.#messages.push(open.message)
      this.#current[who] = open
    }
    open.updatedAt = Date.now()
    const { message } = open
    message.text = join(message.text, text)
    this.#onChange(message)
    if (message.text.length > LONG_MESSAGE && SENTENCE_END.test(message.text)) this.finish(who)
  }

  finish(who) {
    this.#current[who] = null
  }
}

// It isn't documented whether a fragment continues the text or repeats and extends it.
function join(text, fragment) {
  if (!text) return fragment.trimStart()
  return fragment.length > text.length && fragment.startsWith(text) ? fragment : text + fragment
}
