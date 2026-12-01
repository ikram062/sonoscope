import 'dotenv/config'
import app from './app'
import { resetWorkDir } from './services/stems.services.js'

const port = process.env.PORT || 3000

// Stems from a previous run are orphaned (jobs are in memory), so start clean.
await resetWorkDir()

app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`)
})
