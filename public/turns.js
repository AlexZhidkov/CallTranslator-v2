const VOICE_LEVEL = 600 // average loudness, out of 32767, that counts as speech
const PAUSE_MS = 1000 // a shorter pause is still the same speech
const TRANSLATION_MS = 3000 // how long to expect a translation after someone stops

// Works out whose turn it is from both microphones and loudspeakers.
export class Turns {
  #voiceAt = -Infinity // when this side was last heard
  #translationDue = { mine: 0, theirs: 0 } // until when a translation is expected
  #wasSpeaking = false
  #other = 'idle'

  heardMic(pcm) {
    const level = loudness(pcm)
    if (level > VOICE_LEVEL) this.#voiceAt = Date.now()
    return level
  }

  // activity: what the other side's phone says it is doing
  otherIs(activity) {
    if (this.#other === 'speaking' && activity !== 'speaking') {
      this.#translationDue.theirs = Date.now() + TRANSLATION_MS
    }
    if (activity === 'listening') this.#translationDue.mine = 0
    this.#other = activity
  }

  // Returns 'listen', 'speaking', 'other-speaking', 'translating', 'other-listening' or 'free'.
  // holding: whether 'Press to talk' is on and pressed, or null in hands-free
  now({ playing, holding }) {
    const speaking = !playing && (holding ?? Date.now() - this.#voiceAt < PAUSE_MS)
    if (this.#wasSpeaking && !speaking) this.#translationDue.mine = Date.now() + TRANSLATION_MS
    this.#wasSpeaking = speaking
    if (playing) {
      this.#translationDue.theirs = 0
      return 'listen'
    }
    if (speaking) return 'speaking'
    if (this.#other === 'speaking' || Date.now() < this.#translationDue.theirs) return 'other-speaking'
    if (this.#other === 'listening') return 'other-listening'
    if (Date.now() < this.#translationDue.mine) return 'translating'
    return 'free'
  }
}

function loudness(pcm) {
  const samples = new Int16Array(pcm)
  let sum = 0
  for (const sample of samples) sum += sample * sample
  return Math.sqrt(sum / samples.length)
}
