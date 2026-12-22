import { Audio } from './audio.js'
import { Connection } from './connection.js'
import { guessSide, readSecret } from './link.js'
import { STRINGS } from './strings.js'

const $ = (id) => document.getElementById(id)
const secret = readSecret()

let side = guessSide(secret)
let text = STRINGS[side]
let notice = secret ? '' : text.noLink // shown on the start screen
let noticeHint = ''
let audio = null
let connection = null
let wakeLock = null
let state = 'start' // start, connecting, waiting, active, reconnecting (the other side), lost (us)
let mode = 'hands-free'
let speaking = false // in press-to-talk
let translating = true

const inCall = () => state !== 'start'

// ---- Call ----

async function startCall() {
  setState('connecting')
  translating = true
  speaking = false
  try {
    audio = await Audio.open(sendSpeech)
  } catch (error) {
    const blocked = error.name === 'NotAllowedError'
    return showStart(
      blocked ? text.micBlocked : text.micMissing,
      blocked ? text.micBlockedHint : '',
    )
  }
  $('transcript').replaceChildren()
  keepAwake()
  connection = new Connection({
    joinMessage: () => ({ secret, mode: localStorage.getItem('mode') }),
    onMessage: receive,
    onAudio: (pcm) => audio.play(pcm),
    onLost: () => {
      speaking = false
      setState('lost')
    },
    onGaveUp: () => finishCall('lost'),
  })
}

function sendSpeech(pcm) {
  if (state !== 'active' || audio?.playing) return
  if (mode === 'press-to-talk' && !speaking) return
  connection.sendAudio(pcm)
}

function receive(message) {
  switch (message.type) {
    case 'welcome':
      useSide(message.side)
      $('transcript').replaceChildren()
      message.transcript.forEach(showMessage)
      translating = true
      break
    case 'state':
      if (state === 'waiting' && message.state === 'active') audio.chime()
      setState(message.state)
      break
    case 'mode':
      if (mode !== message.mode) speaking = false
      mode = message.mode
      break
    case 'transcript':
      showMessage(message.message)
      break
    case 'translation':
      translating = message.working
      break
    case 'ended':
      return finishCall(message.reason)
  }
  render()
}

function finishCall(reason) {
  connection?.close()
  connection = null
  audio?.close()
  audio = null
  wakeLock?.release()
  wakeLock = null
  $('transcript').replaceChildren()
  showStart(text.ended[reason] ?? text.ended.lost)
}

async function keepAwake() {
  try {
    wakeLock = await navigator.wakeLock?.request('screen')
  } catch {
    // Not allowed right now, for example in battery saver. The call still works.
  }
}

// ---- Screen ----

function showStart(message, hint = '') {
  notice = message
  noticeHint = hint
  setState('start')
}

function setState(next) {
  state = next
  render()
}

function useSide(next) {
  side = next
  text = STRINGS[side]
}

// What to say for the current situation: [status, hint, mood]
function describe() {
  if (state === 'start') return [notice, noticeHint, '']
  if (state === 'connecting') return [text.connecting, '', '']
  if (state === 'waiting') return [text.waiting, `${text.waitingHint} ${text.keepOpen}`, '']
  if (state === 'lost') return [text.reconnecting, '', 'trouble']
  if (state === 'reconnecting') return [text.otherReconnecting, '', 'trouble']
  if (!translating) return [text.noTranslation, '', 'trouble']
  if (audio?.playing) return [text.listen, '', 'listen']
  if (mode === 'press-to-talk' && !speaking) return [text.ready, '', '']
  return [text.talk, '', 'talk']
}

function render() {
  const [status, hint, mood] = describe()
  const pressToTalk = state === 'active' && mode === 'press-to-talk'
  document.documentElement.lang = side
  document.body.dataset.screen = state
  document.body.dataset.mood = mood
  setText($('status'), status)
  setText($('hint'), hint)

  const main = $('main')
  main.hidden = !secret || (inCall() && !pressToTalk)
  main.disabled = pressToTalk && !speaking && (audio.playing || !translating)
  main.classList.toggle('speaking', pressToTalk && speaking)
  setText(main, !inCall() ? text.call : speaking ? text.finished : text.pressToTalk)

  $('end').hidden = !inCall() || state === 'connecting'
  setText($('end'), text.end)

  $('modes').hidden = side !== 'en' || !['active', 'waiting'].includes(state)
  for (const button of $('modes').children) {
    setText(button, STRINGS.en.modes[button.dataset.mode])
    button.setAttribute('aria-pressed', button.dataset.mode === mode)
  }
}

// Leaves unchanged text alone, so screen readers don't repeat it.
function setText(element, value) {
  if (element.textContent !== value) element.textContent = value
}

function showMessage({ id, mine, text: words }) {
  let item = document.getElementById(`message-${id}`)
  if (!item) {
    item = document.createElement('li')
    item.id = `message-${id}`
    item.classList.toggle('mine', mine)
    const who = document.createElement('b')
    who.textContent = mine ? text.mine : text.theirs
    item.append(who, document.createElement('span'))
    $('transcript').prepend(item) // newest on top
  }
  item.lastChild.textContent = words
}

// ---- Events ----

$('main').addEventListener('click', () => {
  if (!inCall()) return startCall()
  speaking = !speaking
  connection.send({ type: speaking ? 'speak' : 'stop' })
  render()
})

$('end').addEventListener('click', () => {
  connection?.send({ type: 'end' })
  finishCall('hung-up')
})

$('modes').addEventListener('click', ({ target }) => {
  const chosen = target.dataset.mode
  if (!chosen) return
  localStorage.setItem('mode', chosen)
  connection.send({ type: 'mode', mode: chosen })
})

document.addEventListener('visibilitychange', () => {
  if (document.hidden || !audio) return
  audio.resume()
  keepAwake()
})

window.addEventListener('hashchange', () => location.reload())

// Playback ends without an event, so the "speak / listen" status is refreshed regularly.
setInterval(() => state === 'active' && render(), 150)

function linkManifest() {
  const link = document.createElement('link')
  link.rel = 'manifest'
  link.href = `manifest-${side}.webmanifest`
  document.head.append(link)
}

linkManifest()
render()
