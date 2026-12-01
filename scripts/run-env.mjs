import { spawn } from 'node:child_process'

const args = process.argv.slice(2)
const separatorIndex = args.indexOf('--')
if (separatorIndex === -1 || separatorIndex === args.length - 1) {
  console.error('Usage: node scripts/run-env.mjs KEY=VALUE ... -- <command> [args...]')
  process.exit(1)
}

const envOverrides = {}
for (const pair of args.slice(0, separatorIndex)) {
  const eqIndex = pair.indexOf('=')
  if (eqIndex > 0) {
    const key = pair.slice(0, eqIndex)
    const value = pair.slice(eqIndex + 1)
    envOverrides[key] = value
  }
}

const [command, ...commandArgs] = args.slice(separatorIndex + 1)
const child = spawn(command, commandArgs, {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, ...envOverrides },
})

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal)
  process.exit(code ?? 1)
})

