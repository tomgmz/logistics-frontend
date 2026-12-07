'use client'

import LogsView from './LogsView'

// The tables live in LogsView so the Archive module can draw the same System
// Logs and Audit Logs tabs over the archived rows.
export default function LogsPage() {
  return <LogsView />
}
