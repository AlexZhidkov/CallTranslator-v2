import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { startApp } from './helpers.js'

test('the page and everything it needs is served', async (t) => {
  const app = await startApp(t)
  const page = await fetch(app.httpUrl)
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-type'), /text\/html/)
  const files = await readdir(new URL('../public/', import.meta.url))
  for (const file of files) {
    const response = await fetch(`${app.httpUrl}/${file}`)
    assert.equal(response.status, 200, file)
    assert.notEqual(response.headers.get('content-type'), 'application/octet-stream', file)
    await response.arrayBuffer()
  }
})

test('only the page files are served', async (t) => {
  const app = await startApp(t)
  for (const path of ['/package.json', '/../package.json', '/%2e%2e/server/config.js', '/nope']) {
    assert.equal((await fetch(app.httpUrl + path)).status, 404, path)
  }
  assert.equal((await fetch(app.httpUrl, { method: 'POST' })).status, 405)
})

test('the browser is told to load nothing from other hosts', async (t) => {
  const app = await startApp(t)
  const policy = (await fetch(app.httpUrl)).headers.get('content-security-policy')
  assert.match(policy, /default-src 'self'/)
  const folder = new URL('../public/', import.meta.url)
  for (const file of await readdir(folder)) {
    if (!/\.(html|css|js|webmanifest)$/.test(file)) continue
    assert.doesNotMatch(await readFile(new URL(file, folder), 'utf8'), /https?:\/\//, file)
  }
})
