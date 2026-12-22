const FROZEN_AFTER_MS = 16_000 // the server sends something at least every 5 seconds
const GIVE_UP_AFTER_MS = 120_000
const RETRY_MS = 2000
const MAX_UNSENT_BYTES = 160_000 // 5 seconds of speech

// A connection to the server that keeps coming back until the call is over.
export class Connection {
  #handlers
  #socket
  #resume = false
  #lastSeenAt
  #lostAt = null
  #watching
  #retrying

  // handlers: joinMessage(), onMessage(message), onAudio(buffer), onLost(), onGaveUp()
  constructor(handlers) {
    this.#handlers = handlers
    this.#watching = setInterval(() => this.#checkAlive(), 1000)
    this.#open()
  }

  send(message) {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message))
  }

  sendAudio(buffer) {
    const socket = this.#socket
    if (socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > MAX_UNSENT_BYTES) return
    socket.send(buffer)
  }

  close() {
    clearInterval(this.#watching)
    clearTimeout(this.#retrying)
    const socket = this.#socket
    this.#socket = null
    socket?.close()
  }

  #open() {
    const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/call`)
    socket.binaryType = 'arraybuffer'
    this.#socket = socket
    this.#lastSeenAt = Date.now()
    socket.onopen = () =>
      this.send({ type: 'join', resume: this.#resume, ...this.#handlers.joinMessage() })
    socket.onmessage = ({ data }) => {
      if (this.#socket !== socket) return
      this.#lastSeenAt = Date.now()
      if (typeof data !== 'string') return this.#handlers.onAudio(data)
      const message = JSON.parse(data)
      if (message.type === 'welcome') this.#lostAt = null
      if (message.type === 'state' && message.state === 'active') this.#resume = true
      this.#handlers.onMessage(message)
    }
    socket.onclose = () => {
      if (this.#socket === socket) this.#lost()
    }
  }

  // A frozen connection may never report that it closed.
  #checkAlive() {
    if (this.#socket && Date.now() - this.#lastSeenAt > FROZEN_AFTER_MS) this.#lost()
  }

  #lost() {
    const socket = this.#socket
    this.#socket = null
    socket.close()
    this.#lostAt ??= Date.now()
    if (Date.now() - this.#lostAt > GIVE_UP_AFTER_MS) {
      this.close()
      return this.#handlers.onGaveUp()
    }
    this.#handlers.onLost()
    this.#retrying = setTimeout(() => this.#open(), RETRY_MS)
  }
}
