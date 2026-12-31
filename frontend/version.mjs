import { execFileSync } from 'node:child_process'

// "1.2.0", or "1.2.0-3-g85dbc12" when there are 3 commits after that version
export function version () {
  try {
    return execFileSync('git', ['describe', '--tags', '--match', 'v*', '--always'],
      { cwd: import.meta.dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().replace(/^v/, '')
  } catch {
    return 'unknown' // Built without Git
  }
}
