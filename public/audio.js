const MIC_RATE = 16000
const VOICE_RATE = 24000
const LEAD_SECONDS = 0.25 // a small reserve against uneven delivery
const TAIL_SECONDS = 0.4 // echo still in the room after playback stops

// The phone's microphone and loudspeaker. Must be opened from a button press.
export class PhoneAudio {
  #stream
  #mic
  #speaker
  #playsUntil = 0

  static async open(onMicChunk) {
    const audio = new PhoneAudio()
    // Created before asking for the microphone, while the button press still counts.
    audio.#speaker = new AudioContext({ sampleRate: VOICE_RATE })
    audio.#mic = new AudioContext({ sampleRate: MIC_RATE })
    try {
      audio.#stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      })
      await audio.#mic.audioWorklet.addModule('mic-worklet.js')
    } catch (error) {
      audio.close()
      throw error
    }
    const worklet = new AudioWorkletNode(audio.#mic, 'mic')
    worklet.port.onmessage = ({ data }) => onMicChunk(data)
    audio.#mic.createMediaStreamSource(audio.#stream).connect(worklet)
    worklet.connect(audio.#mic.destination) // it outputs silence, but must be connected to run
    audio.resume()
    return audio
  }

  get playing() {
    return this.#speaker.currentTime < this.#playsUntil + TAIL_SECONDS && this.#playsUntil > 0
  }

  play(pcm) {
    const samples = new Int16Array(pcm)
    if (!samples.length) return
    const buffer = this.#speaker.createBuffer(1, samples.length, VOICE_RATE)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768
    const source = this.#speaker.createBufferSource()
    source.buffer = buffer
    source.connect(this.#speaker.destination)
    const now = this.#speaker.currentTime
    const startAt = this.#playsUntil > now ? this.#playsUntil : now + LEAD_SECONDS
    source.start(startAt)
    this.#playsUntil = startAt + buffer.duration
  }

  chime() {
    const now = this.#speaker.currentTime
    for (const [delay, pitch] of [[0, 660], [0.18, 880]]) {
      const tone = this.#speaker.createOscillator()
      const volume = this.#speaker.createGain()
      tone.frequency.value = pitch
      volume.gain.setValueAtTime(0.3, now + delay)
      volume.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.5)
      tone.connect(volume).connect(this.#speaker.destination)
      tone.start(now + delay)
      tone.stop(now + delay + 0.5)
    }
  }

  // Android pauses audio for phone calls and hidden pages.
  resume() {
    this.#speaker.resume()
    this.#mic.resume()
  }

  close() {
    for (const track of this.#stream?.getTracks() ?? []) track.stop()
    this.#mic.close()
    this.#speaker.close()
  }
}
