const CHUNK_SAMPLES = 1600 // 100 ms at 16 kHz

class Mic extends AudioWorkletProcessor {
  #chunk = new Int16Array(CHUNK_SAMPLES)
  #filled = 0

  process([input]) {
    for (const sample of input[0] ?? []) {
      this.#chunk[this.#filled++] = Math.max(-1, Math.min(1, sample)) * 32767
      if (this.#filled === CHUNK_SAMPLES) {
        this.port.postMessage(this.#chunk.buffer, [this.#chunk.buffer])
        this.#chunk = new Int16Array(CHUNK_SAMPLES)
        this.#filled = 0
      }
    }
    return true
  }
}

registerProcessor('mic', Mic)
