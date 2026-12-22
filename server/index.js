import { loadConfig } from './config.js'
import { startServer } from './server.js'

const log = (entry) => console.log(JSON.stringify({ time: new Date().toISOString(), ...entry }))

try {
  const server = await startServer(loadConfig(process.env), { log })
  log({ event: 'server-started', port: server.port })
  process.once('SIGTERM', async () => {
    await server.stop()
    process.exit(0)
  })
} catch (error) {
  console.error(`Could not start: ${error.message}`)
  process.exit(1)
}
