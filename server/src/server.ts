import 'dotenv/config'
import app from './app'
import { resetWorkDir as resetStemsDir, stopAllJobs as stopStemJobs } from './services/stems.services.js'
import { resetWorkDir as resetAnalyzeDir, stopAllJobs as stopAnalyzeJobs } from './services/analyze.services.js'

const port = process.env.PORT || 3000

// Files from a previous run are orphaned (jobs are in memory), so start clean.
await Promise.all([resetStemsDir(), resetAnalyzeDir()])

// Python jobs are child processes: stop them with the server (Ctrl-C, or tsx
// watch restarting after an edit) instead of leaving Demucs running orphaned.
const shutdown = () => {
  stopStemJobs()
  stopAnalyzeJobs()
  process.exit(0)
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)

app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`)
})
