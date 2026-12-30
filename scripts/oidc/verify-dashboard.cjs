const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const { chromium } = require('playwright')

const origin = 'http://127.0.0.1:15173'
const directory = origin + '/api/v1/facilities'
const north = {
  facility: 'd936bb7d-3027-47aa-a47b-d04a37e07310',
  username: 'north-admin',
  password: process.env.OIDC_TEST_NORTH_PASSWORD,
  displayName: 'North Admin',
  facilityName: 'Reference Tower',
  capacity: '7,200',
}
const south = {
  facility: 'ea7a411a-e748-49e6-92de-e86b050da367',
  username: 'south-admin',
  password: process.env.OIDC_TEST_SOUTH_PASSWORD,
  displayName: 'South Admin',
  facilityName: 'South browser rehearsal garage',
  capacity: '1',
}
const operator = {
  ...north,
  username: 'north-operator',
  password: process.env.OIDC_TEST_OPERATOR_PASSWORD,
  displayName: 'North Operator',
}
const unassigned = { username: 'unassigned', password: process.env.OIDC_TEST_UNASSIGNED_PASSWORD }
const accounts = [north, south, operator, unassigned]

const occupancy = (facility) => '/api/v1/facilities/' + facility + '/occupancy'
const audit = (facility) => '/api/v1/facilities/' + facility + '/audit-events'
const vehicle = 'DEMO 501'

async function verifyParkingWorkflow(page) {
  const dateInput = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString().slice(0, 16)
  await page.getByRole('link', { name: 'Reservations' }).click()
  await page.locator('#reservation-vehicle').fill(vehicle)
  await page.getByLabel('Arrival window starts').fill(dateInput(10))
  await page.getByLabel('Arrival window ends').fill(dateInput(20))
  await page.getByRole('button', { name: 'Create reservation', exact: true }).click()
  await page.getByText('Reservation confirmed', { exact: true }).waitFor()
  await page.locator('#reservation-search').fill(vehicle)
  await page.getByRole('button', { name: 'Search reservations' }).click()
  const reservation = page.locator('.reservation-row')
  await reservation.getByRole('button', { name: 'Cancel reservation' }).click()
  await reservation.getByText('CANCELLED', { exact: true }).waitFor()

  await page.getByRole('link', { name: 'Parking operations' }).click()
  await page.locator('#entry-vehicle').fill(vehicle)
  await page.getByRole('button', { name: 'Assign space' }).click()
  await page.getByText('Entry recorded', { exact: true }).waitFor()
  const overview = page.getByRole('link', { name: 'Overview' })
  const occupied = page.locator('.metric-card').filter({ has: page.getByText('Occupied', { exact: true }) })
  await overview.click()
  await occupied.getByText('1', { exact: true }).waitFor()
  await page.getByRole('link', { name: 'Parking operations' }).click()
  await page.locator('#exit-vehicle').fill(vehicle)
  await page.getByRole('button', { name: 'Complete exit', exact: true }).click()
  await page.getByText('Exit completed', { exact: true }).waitFor()
  await page.locator('.receipt-summary').getByText(/^Receipt [0-9a-f-]+ · \d+ billing increments$/i).waitFor()
  await overview.click()
  await occupied.getByText('0', { exact: true }).waitFor()
  console.log('Packaged dashboard: reservation, check-in, occupancy, checkout, and receipt passed')
}

async function readReceiptViaSessionSearch(page) {
  await page.getByRole('link', { name: 'Session search' }).click()
  await page.getByLabel('Vehicle identifier').fill(vehicle)
  const history = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return url.origin === origin && url.pathname === '/api/v1/facilities/' + north.facility + '/parking-sessions'
      && url.searchParams.get('vehicleIdentifier') === vehicle
  })
  await page.getByRole('button', { name: 'Search sessions' }).click()
  const result = await history
  assert.equal(result.status(), 200)
  const completed = (await result.json()).filter((session) => session.status === 'COMPLETED')
  assert.equal(completed.length, 1)
  const [{ sessionId, space, receipt }] = completed
  assert.ok(receipt?.receiptId)
  await page.getByText(/^Receipt total .+ CAD$/).waitFor()
  return { sessionId, space, receipt }
}

async function signIn(page, own) {
  const document = await page.goto(origin)
  assert.equal(await document.headerValue('x-content-type-options'), 'nosniff')
  await page.getByRole('heading', { name: 'Operator sign-in' }).waitFor()
  const authorizationRequest = page.waitForRequest((request) =>
    new URL(request.url()).pathname.endsWith('/protocol/openid-connect/auth'))
  await page.getByRole('button', { name: 'Continue with identity provider' }).click()
  const authorize = new URL((await authorizationRequest).url()).searchParams
  assert.equal(authorize.get('response_type'), 'code')
  assert.equal(authorize.get('code_challenge_method'), 'S256')
  assert.match(authorize.get('code_challenge') ?? '', /^[A-Za-z0-9_-]{43}$/)

  await page.locator('#username').fill(own.username)
  await page.locator('#password').fill(own.password)
  const tokenResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith('/protocol/openid-connect/token') &&
    response.request().method() === 'POST')
  await page.locator('#kc-login').click()
  const response = await tokenResponse
  assert.equal(response.status(), 200)
  return response.json()
}

async function signOut(page) {
  const logoutRequest = page.waitForRequest((request) =>
    new URL(request.url()).pathname.endsWith('/protocol/openid-connect/logout'))
  await page.getByRole('button', { name: 'Sign out' }).click()
  await logoutRequest
  await page.getByRole('heading', { name: 'Operator sign-in' }).waitFor()
  await page.reload()
  await page.getByRole('heading', { name: 'Operator sign-in' }).waitFor()
  assert.equal((await page.request.get(directory)).status(), 401)
}

async function verifyAccount(page, own, other, phase, snapshotFile) {
  const directoryResponse = page.waitForResponse((response) => response.url() === directory)
  const dashboardResponse = page.waitForResponse((response) =>
    response.url() === origin + occupancy(own.facility))
  const tokens = await signIn(page, own)
  const assigned = await directoryResponse
  assert.equal(assigned.status(), 200)
  assert.deepEqual(await assigned.json(), [{ id: own.facility, name: own.facilityName }])
  const response = await dashboardResponse
  assert.equal(response.status(), 200, 'the secured API must accept the dashboard access token')
  assert.equal((await response.json()).facilityId, own.facility)
  const operatorName = page.locator('.operator-name')
  await operatorName.waitFor()
  assert.ok([own.displayName, own.username].includes((await operatorName.textContent())?.trim()),
    'the dashboard must identify the account that signed in')
  await page.getByRole('region', { name: 'Current facility occupancy' })
    .getByText(own.capacity, { exact: true }).first().waitFor()
  await page.getByRole('heading', { name: own.facilityName, exact: true }).waitFor()
  assert.equal(await page.getByRole('heading', { name: other.facilityName, exact: true }).count(), 0)

  const authorization = await response.request().headerValue('authorization')
  assert.ok(authorization?.startsWith('Bearer '), 'occupancy request must carry a bearer token')
  assert.ok(typeof tokens.id_token === 'string', 'issuer must return an ID token for the browser client')
  const wrongAudience = await page.request.get(origin + occupancy(own.facility), {
    headers: { authorization: 'Bearer ' + tokens.id_token },
  })
  assert.equal(wrongAudience.status(), 401, 'the API must reject the signed token intended for the SPA')
  const otherResponse = await page.request.get(origin + occupancy(other.facility), {
    headers: { authorization },
  })
  assert.equal(otherResponse.status(), 403)
  assert.equal((await otherResponse.json()).code, 'ACCESS_DENIED')

  const auditResponse = await page.request.get(origin + audit(own.facility), { headers: { authorization } })
  assert.equal(auditResponse.status(), own === operator ? 403 : 200)
  if (own === operator) {
    assert.equal((await auditResponse.json()).code, 'ACCESS_DENIED')
    if (phase === 'record') await verifyParkingWorkflow(page)
    const snapshot = await readReceiptViaSessionSearch(page)
    if (phase === 'record') {
      await fs.writeFile(snapshotFile, JSON.stringify(snapshot), { flag: 'wx', mode: 0o600 })
    } else {
      const baseline = JSON.parse(await fs.readFile(snapshotFile, 'utf8'))
      assert.deepEqual(snapshot, baseline, 'the restored session, space, and receipt must match the baseline')
      console.log('Packaged dashboard: the restored database returned the same completed session and receipt')
    }
  }

  await signOut(page)
  assert.equal((await page.request.get(origin + occupancy(own.facility))).status(), 401)
  console.log(own.displayName + ': sign-in, occupancy, audience, facility and audit authorization, and sign-out passed')
}

async function verifyUnassigned(page) {
  const directoryResponse = page.waitForResponse((response) => response.url() === directory)
  const tokens = await signIn(page, unassigned)
  const assigned = await directoryResponse
  assert.equal(assigned.status(), 200)
  assert.deepEqual(await assigned.json(), [])
  await page.getByText('No parking facilities are assigned to this account. Contact your administrator.').waitFor()
  const headers = { authorization: 'Bearer ' + tokens.access_token }
  for (const facility of [north.facility, south.facility]) {
    const response = await page.request.get(origin + occupancy(facility), { headers })
    assert.equal(response.status(), 403)
    assert.equal((await response.json()).code, 'ACCESS_DENIED')
  }
  await signOut(page)
  console.log('Unassigned account: sign-in without facility access and sign-out passed')
}

async function main() {
  const [phase, snapshotFile] = process.argv.slice(2)
  assert.ok(['record', 'compare'].includes(phase) && snapshotFile, 'expected phase and snapshot filename')
  assert.ok(accounts.every((account) => account.password), 'run via verify-dashboard-oidc.sh')
  const issuerHost = process.env.OIDC_TEST_ISSUER_HOST
  assert.equal(issuerHost, 'oidc.parking.test')
  const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP ' + issuerHost + ' 127.0.0.1'] })
  try {
    const page = await browser.newPage({ timezoneId: 'UTC' })
    page.setDefaultTimeout(20000)
    await verifyAccount(page, north, south, phase, snapshotFile)
    // Reuse the browser so South's credential prompt also checks that North's IdP session ended.
    await verifyAccount(page, south, north, phase, snapshotFile)
    await verifyAccount(page, operator, south, phase, snapshotFile)
    await verifyUnassigned(page)
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  let message = error.message
  for (const { password } of accounts) {
    if (password) message = message.replaceAll(password, '[redacted]')
  }
  console.error(message)
  process.exitCode = 1
})
