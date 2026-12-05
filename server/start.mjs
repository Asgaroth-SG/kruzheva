import { logFatal } from './logger.mjs'

function stop(error) {
  logFatal(error)
  process.exit(1)
}

process.on('uncaughtException', stop)

try {
  await import('./index.mjs')
} catch (error) {
  stop(error)
}
