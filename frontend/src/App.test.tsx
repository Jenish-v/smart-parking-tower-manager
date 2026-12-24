import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { User } from 'oidc-client-ts'
import { Link, MemoryRouter } from 'react-router-dom'

import { App } from './App'
import { listAssignedFacilities } from './api/facilities'
import { getOccupancy } from './api/parkingSessions'
import { AuthContext } from './auth/AuthContext'

vi.mock('./api/facilities', () => ({ listAssignedFacilities: vi.fn() }))

vi.mock('./auth/AuthCallbackPage', () => ({
  AuthCallbackPage: () => <Link to="/reservations">Finish callback</Link>,
}))

vi.mock('./api/parkingSessions', async (importOriginal) => ({
  ...await importOriginal<typeof import('./api/parkingSessions')>(),
  getOccupancy: vi.fn().mockResolvedValue({
    facilityId: 'd936bb7d-3027-47aa-a47b-d04a37e07310',
    capturedAt: '2026-08-21T22:30:00Z',
    totalSpaces: 7200,
    operationalSpaces: 7200,
    occupiedSpaces: 0,
    availableSpaces: 7200,
    floors: [],
  }),
  openOccupancyStream: vi.fn().mockReturnValue(vi.fn()),
}))

describe('operator application', () => {
  const assignedUser = new User({
    access_token: 'test-access-token',
    token_type: 'Bearer',
    profile: { sub: 'operator', iss: 'https://identity.test', aud: 'operator-ui', exp: 2, iat: 1 },
  })
  const north = { id: 'north', name: 'North garage' }
  const south = { id: 'south', name: 'South garage' }

  function renderSecured(path = '/') {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <AuthContext.Provider value={{
          enabled: true, user: assignedUser, loading: false, error: null,
          signIn: vi.fn(), signOut: vi.fn(),
        }}>
          <App />
        </AuthContext.Provider>
      </MemoryRouter>,
    )
  }

  it('renders current occupancy for the maintained facility model', async () => {
    render(<MemoryRouter><App /></MemoryRouter>)

    expect(screen.getByRole('heading', { name: 'Reference tower' })).toBeInTheDocument()
    expect(await screen.findAllByText('7,200')).toHaveLength(3)
    expect(screen.getByText('15-second fallback active')).toBeInTheDocument()
  })

  it('navigates to parking operations through the main layout', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><App /></MemoryRouter>)

    await user.click(screen.getByRole('link', { name: 'Parking operations' }))

    expect(screen.getByRole('heading', { name: 'Entry and exit' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Assign space' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Complete exit' })).toBeDisabled()
  })

  it('leaves the callback route when the router returns to the operator workspace', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter initialEntries={['/auth/callback']}><App /></MemoryRouter>)

    await user.click(screen.getByRole('link', { name: 'Finish callback' }))

    expect(screen.queryByRole('link', { name: 'Finish callback' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Reservations' })).toHaveAttribute('aria-current', 'page')
  })

  it('opens an assigned facility and clears a parking form when switching facilities', async () => {
    vi.mocked(listAssignedFacilities).mockResolvedValueOnce([north, south])
    const user = userEvent.setup()
    renderSecured()

    await screen.findByRole('heading', { name: north.name })
    expect(getOccupancy).toHaveBeenCalledWith(north.id, expect.any(AbortSignal))
    await user.click(screen.getByRole('link', { name: 'Parking operations' }))
    await user.type(screen.getAllByLabelText('Vehicle identifier')[0], 'DEMO 101')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Facility' }), south.id)

    expect(screen.getAllByLabelText('Vehicle identifier')[0]).toHaveValue('')
    await user.click(screen.getByRole('link', { name: 'Overview' }))
    await screen.findByRole('heading', { name: south.name })
    await waitFor(() => expect(getOccupancy).toHaveBeenCalledWith(south.id, expect.any(AbortSignal)))
  })

  it('offers retry without opening the reference facility on a directory failure or empty assignment', async () => {
    vi.mocked(getOccupancy).mockClear()
    vi.mocked(listAssignedFacilities).mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce([])
    const user = userEvent.setup()
    renderSecured('/operations')

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load assigned facilities.')
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText(/No parking facilities are assigned/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled()
    expect(screen.queryByRole('heading', { name: 'Entry and exit' })).not.toBeInTheDocument()
    expect(getOccupancy).not.toHaveBeenCalled()
  })
})
