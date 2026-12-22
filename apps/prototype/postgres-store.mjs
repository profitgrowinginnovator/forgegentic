import { execFile } from 'node:child_process'

export async function postgresStudioStore({ engine, namespace, url, initialize = true }) {
  function query(action, input) {
    return new Promise((resolve, reject) => {
      const child = execFile(engine, ['studio-database', action], {
        env: {
          ...process.env,
          FORGEGENTIC_DATABASE_NAMESPACE: namespace,
          FORGEGENTIC_DATABASE_URL: url,
        },
        timeout: 60000,
        maxBuffer: 32 * 1024 * 1024,
      }, (error, stdout) => {
        if (error) reject(new Error('Studio could not access PostgreSQL. Check the connection and database privileges.'))
        else resolve(stdout.trim())
      })
      child.stdin.on('error', () => {}) // The exit handler reports early process termination.
      child.stdin.end(input)
    })
  }
  if (initialize) await query('init')
  async function snapshot() {
    return JSON.parse(await query('read'))
  }
  return {
    async read() {
      return (await snapshot()).state
    },
    async change(mutation) {
      // Mutations are synchronous and only change the supplied state. Retry on a competing write.
      for (let attempt = 0; attempt < 8; attempt++) {
        const { revision, state } = await snapshot()
        const result = await mutation(state)
        if (await query('save', JSON.stringify({ revision, state })) === 't') return result
      }
      throw new Error('Studio state changed repeatedly. Retry this action.')
    },
  }
}
