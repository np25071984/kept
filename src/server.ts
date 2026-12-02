import { checkRole, createDb } from './db/db.js'
import { loadConfig } from './config.js'
import { buildApp } from './http/app.js'
import { runDueRepeats } from './ledger/repeats.js'
import { sendDueSummaries } from './ledger/summaryEmails.js'
import { logMailer } from './mail/log.js'
import { resendMailer } from './mail/resend.js'
import { pruneExpired } from './oauth/prune.js'
import { turnstile } from './oauth/turnstile.js'

const config = loadConfig()
const db = createDb(config.databaseUrl)
const roleError = await checkRole(db)
if (roleError) {
  console.error(roleError)
  process.exit(1)
}
const mailer = config.resendApiKey ? resendMailer({ apiKey: config.resendApiKey, from: config.mailFrom }) : logMailer()
const humanCheck = config.turnstile ? turnstile(config.turnstile.siteKey, config.turnstile.secretKey) : null
const app = await buildApp({ db, mailer, publicUrl: config.publicUrl, logger: true, trustProxy: config.trustProxy, humanCheck })

// Repeats come due at midnight in each owner's time zone, so the scheduler runs often and creates whatever is due.
// It also sends the summary emails that are due and deletes expired sign-in state.
const stopping = new AbortController()
async function tick() {
  try {
    const created = await runDueRepeats(db)
    if (created > 0) app.log.info({ created }, 'repeats registered')
  } catch (error) {
    app.log.error(error, 'repeat scheduler failed')
  }
  try {
    const { sent, failed } = await sendDueSummaries(db, mailer, config.publicUrl, new Date(), stopping.signal)
    if (sent > 0) app.log.info({ sent }, 'summary emails sent')
    for (const error of failed) app.log.error(error, 'a summary email failed')
  } catch (error) {
    app.log.error(error, 'summary emails failed')
  }
  try {
    const pruned = await pruneExpired(db)
    if (pruned > 0) app.log.info({ pruned }, 'expired sign-in state deleted')
  } catch (error) {
    app.log.error(error, 'pruning expired sign-in state failed')
  }
}
// A run still going when the next is due finishes alone: the next one starts on the following interval.
let running: Promise<void> | null = null
const schedule = () => {
  running ??= tick().finally(() => { running = null })
}
const timer = setInterval(schedule, config.schedulerIntervalMs)
schedule()

// On shutdown the scheduler claims nothing more and waits for the emails in flight, so none is left `sending`.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    clearInterval(timer)
    stopping.abort()
    await running
    await app.close()
    await db.destroy()
    process.exit(0)
  })
}

await app.listen({ port: config.port, host: '0.0.0.0' })
