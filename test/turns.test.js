import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LINKS, sleep, startApp } from './helpers.js'

const is = (activity) => (message) => message.activity === activity

test('each side is told when the other is speaking or listening', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  ru.send({ type: 'activity', activity: 'speaking' })
  await en.receives('other', is('speaking'))
  en.send({ type: 'activity', activity: 'listening' })
  await ru.receives('other', is('listening'))
  assert.equal(ru.all('other').some(is('speaking')), false)
})

test('an unknown activity is not passed on', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  ru.send({ type: 'activity', activity: '<b>dancing</b>' })
  await sleep(30)
  assert.ok(en.all('other').every(is('idle')))
})

test('a phone that joins learns what the other side is doing', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  ru.send({ type: 'activity', activity: 'speaking' })
  await en.receives('other', is('speaking'))
  const second = await app.join(LINKS.family.en)
  await second.receives('other', is('speaking'))
})

test('a side that drops while speaking is no longer shown as speaking', async (t) => {
  const app = await startApp(t)
  const { ru, en } = await app.startCall()
  ru.send({ type: 'activity', activity: 'speaking' })
  await en.receives('other', is('speaking'))
  ru.drop()
  await en.isIn('reconnecting')
  assert.equal(en.last('other').activity, 'idle')
})
