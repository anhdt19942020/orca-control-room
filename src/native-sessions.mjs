// What Orca's session database says about its sessions: the Claude log each one writes and until when it is held.
const QUERY = `SELECT adopted_native_id AS nativeId,
  CASE WHEN json_valid(record_json) THEN json_extract(record_json, '$.provider') END AS provider,
  CASE WHEN json_valid(record_json) THEN json_extract(record_json, '$.lease.leaseDeadlineAt') END AS leaseUntil,
  CASE WHEN json_valid(record_json) THEN json_extract(record_json, '$.accountHome.path') END AS configDir
  FROM agent_session_records WHERE session_id = ?`

// → Map(orcaSessionId → { claudeSessionId, leaseUntil, configDir }). A session the database does not know has no entry.
export async function readNativeSessions(file, ids) {
  // Loaded here, so that a runtime without SQLite fails like any unreadable database.
  const { DatabaseSync } = await import('node:sqlite')
  const database = new DatabaseSync(file, { readOnly: true })
  try {
    const statement = database.prepare(QUERY)
    return new Map(ids.flatMap((id) => {
      const row = statement.get(id)
      if (!row) return []
      const claudeSessionId = row.provider === 'claude' ? row.nativeId ?? null : null
      return [[id, { claudeSessionId, leaseUntil: row.leaseUntil ?? null, configDir: row.configDir ?? null }]]
    }))
  } finally {
    database.close()
  }
}
