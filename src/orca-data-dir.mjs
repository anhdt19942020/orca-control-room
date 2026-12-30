import os from 'node:os'
import path from 'node:path'

// The folder where the Orca app keeps its own databases.
export function defaultOrcaDataDir({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'orca')
  return path.join(env.APPDATA ?? '', 'orca')
}
