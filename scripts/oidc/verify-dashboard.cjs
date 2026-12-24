const assert = require('node:assert/strict')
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

const occupancy = (facility) => '/api/v1/facilities/' + facility + '/occupancy'

async function verifyAccount(page, own, other) {
  await page.goto(origin)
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
  const directoryResponse = page.waitForResponse((response) => response.url() === directory)
  const dashboardResponse = page.waitForResponse((response) =>
    response.url() === origin + occupancy(own.facility))
  const tokenResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith('/protocol/openid-connect/token') &&
    response.request().method() === 'POST')
  await page.locator('#kc-login').click()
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
  const tokens = await (await tokenResponse).json()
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

  const logoutRequest = page.waitForRequest((request) =>
    new URL(request.url()).pathname.endsWith('/protocol/openid-connect/logout'))
  await page.getByRole('button', { name: 'Sign out' }).click()
  await logoutRequest
  await page.getByRole('heading', { name: 'Operator sign-in' }).waitFor()
  await page.reload()
  await page.getByRole('heading', { name: 'Operator sign-in' }).waitFor()
  assert.equal((await page.request.get(directory)).status(), 401)
  assert.equal((await page.request.get(origin + occupancy(own.facility))).status(), 401)
  console.log(own.displayName + ': PKCE sign-in, own occupancy, audience rejection, facility denial, and sign-out passed')
}

async function main() {
  assert.ok(north.password && south.password, 'run via verify-dashboard-oidc.sh')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(20000)
    await verifyAccount(page, north, south)
    // Reuse the browser so South's credential prompt also checks that North's IdP session ended.
    await verifyAccount(page, south, north)
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  let message = error.message
  for (const password of [north.password, south.password]) {
    if (password) message = message.replaceAll(password, '[redacted]')
  }
  console.error(message)
  process.exitCode = 1
})
