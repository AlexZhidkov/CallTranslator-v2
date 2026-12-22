import { readSecret } from './link.js'

// Open as /check.html?vpn=on#secret or /check.html?vpn=off#secret. Results go to the server log.
const $ = (id) => document.getElementById(id)
const CHUNK = new Uint8Array(3200) // 100 ms of microphone audio

$('main').addEventListener('click', () => {
  $('main').hidden = true
  navigator.wakeLock?.request('screen').catch(() => {})
  $('status').textContent = 'Соединяем…'
  const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/check`)
  socket.binaryType = 'arraybuffer'
  let receivedBytes = 0
  let longestGapMs = 0
  let lastSeenAt = 0
  let secondsLeft = 0
  let done = false
  let timers = []

  const finish = (status, hint) => {
    timers.forEach(clearInterval)
    if (done) return
    done = true
    $('status').textContent = status
    $('hint').textContent = hint
    $('main').textContent = 'Повторить'
    $('main').hidden = false
    socket.close()
  }

  const start = (seconds) => {
    secondsLeft = seconds
    lastSeenAt = Date.now()
    timers = [
      setInterval(() => socket.send(crypto.getRandomValues(CHUNK)), 100),
      setInterval(() => {
        longestGapMs = Math.max(longestGapMs, Date.now() - lastSeenAt)
        socket.send(JSON.stringify({ type: 'report', receivedBytes, longestGapMs }))
        secondsLeft = Math.max(0, secondsLeft - 1)
        $('status').textContent = `Осталось ${secondsLeft} сек.`
        if (Date.now() - lastSeenAt > 20_000) failed()
      }, 1000),
    ]
  }

  const failed = () => finish('Связь прервалась', 'Спасибо! Результат уже отправлен.')

  socket.onopen = () => {
    const vpn = new URLSearchParams(location.search).get('vpn')
    socket.send(JSON.stringify({ type: 'join', secret: readSecret(), vpn }))
  }
  socket.onmessage = ({ data }) => {
    if (lastSeenAt) longestGapMs = Math.max(longestGapMs, Date.now() - lastSeenAt)
    lastSeenAt = Date.now()
    if (typeof data !== 'string') return void (receivedBytes += data.byteLength)
    const message = JSON.parse(data)
    if (message.type === 'started') start(message.seconds)
    if (message.type === 'done') finish('Готово!', 'Спасибо! Связь работает. Страницу можно закрыть.')
    if (message.type === 'ended') finish('Эта ссылка не работает', 'Попросите новую ссылку.')
  }
  socket.onclose = failed
})
