import { hashPassword } from './auth.js'

let password = ''
for await (const chunk of process.stdin) password += chunk
password = password.replace(/\r?\n$/, '')
if (password.length < 14 || password.length > 256) {
  console.error('Provide a password of 14 to 256 characters on standard input.')
  process.exitCode = 1
} else {
  console.log(hashPassword(password))
}
