import { NavLink, Outlet } from 'react-router-dom'

import { useAuth } from '../auth/AuthContext'
import { useFacility } from '../facility/FacilityContext'

const navigation = [
  { to: '/', label: 'Overview', end: true },
  { to: '/operations', label: 'Parking operations' },
  { to: '/reservations', label: 'Reservations' },
  { to: '/sessions', label: 'Session search' },
]

export function AppShell() {
  const { enabled, user, signOut } = useAuth()
  const facility = useFacility()
  const displayName = user?.profile.name ?? user?.profile.preferred_username ?? user?.profile.sub
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <header className="topbar">
        <img className="brand-mark" src="/smart-parking-logo.png" width={40} height={40} alt="" />
        <div>
          <p className="eyebrow">Smart Parking</p>
          <p className="product-name">Tower Operations</p>
        </div>
        <div className="environment-status">
          <span className="status-dot" aria-hidden="true" />
          {enabled ? <span className="operator-name">{displayName}</span> : 'Local development'}
          {enabled && (
            <button className="sign-out-button" type="button" onClick={() => void signOut()}>Sign out</button>
          )}
        </div>
      </header>
      <aside className="sidebar" aria-label="Primary navigation">
        <p className="nav-label">Workspace</p>
        {facility.name && (
          <div className="facility-control">
            {facility.choices.length > 1 ? (
              <label>
                Facility
                <select value={facility.id} onChange={(event) => facility.select?.(event.target.value)}>
                  {facility.choices.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
            ) : <p>{facility.name}</p>}
          </div>
        )}
        <nav>
          {navigation.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => isActive ? 'nav-link active' : 'nav-link'}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        {!enabled && <div className="sidebar-note">
          <p className="sidebar-note-title">Reference facility</p>
          <p>6 floors · 36 zones · 7,200 spaces</p>
        </div>}
      </aside>
      <main id="main-content" className="main-content" tabIndex={-1}>
        <Outlet key={facility.id} />
      </main>
    </div>
  )
}
