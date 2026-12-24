import { useEffect, useState, type ReactNode } from 'react'
import type { User } from 'oidc-client-ts'

import { listAssignedFacilities, type AssignedFacility } from '../api/facilities'
import { useAuth } from '../auth/AuthContext'
import { FacilityContext } from './FacilityContext'

type FacilityResult = { user: User; facilities: AssignedFacility[] | null }

export function AssignedWorkspace({ user, children }: { user: User; children: ReactNode }) {
  const { signOut } = useAuth()
  const [result, setResult] = useState<FacilityResult>()
  const [selected, select] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void listAssignedFacilities(controller.signal)
      .then((facilities) => {
        if (!controller.signal.aborted) setResult({ user, facilities })
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ user, facilities: null })
      })
    return () => controller.abort()
  }, [attempt, user])

  const current = result?.user === user ? result : undefined
  const facilities = current?.facilities
  const active = facilities?.find((facility) => facility.id === selected) ?? facilities?.[0]

  if (facilities && active) {
    return <FacilityContext.Provider value={{ ...active, choices: facilities, select }}>{children}</FacilityContext.Provider>
  }

  return (
    <main className="auth-page">
      <h1>Facility access</h1>
      {!current && <p role="status">Loading assigned facilities…</p>}
      {current && facilities === null && (
        <>
          <p role="alert">Could not load assigned facilities.</p>
          <button type="button" className="auth-button" onClick={() => { setResult(undefined); setAttempt(attempt + 1) }}>Retry</button>
        </>
      )}
      {facilities?.length === 0 && <p>No parking facilities are assigned to this account. Contact your administrator.</p>}
      <button type="button" className="auth-button" onClick={() => void signOut()}>Sign out</button>
    </main>
  )
}
