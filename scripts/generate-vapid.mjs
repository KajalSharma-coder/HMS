import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(path.resolve(__dirname, '../backend/package.json'))
const webpush = require('web-push')

const keys = webpush.generateVAPIDKeys()
console.log('Add these to your private root .env file (never commit or expose VAPID_PRIVATE_KEY):')
console.log('PUSH_NOTIFICATIONS_ENABLED=true')
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`)
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`)
console.log('VAPID_SUBJECT=mailto:notifications@careflow.example')
