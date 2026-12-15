const assert = require('node:assert/strict')
const { chromium, webkit } = require('playwright')

const lanWebKit = process.argv[2] === 'lan-webkit'
const origin = lanWebKit ? process.env.DASHBOARD_LAN_ORIGIN : 'http://localhost:5173'
const widths = lanWebKit ? [430, 390, 375, 320, 390] : [1440, 1024, 768, 390, 320, 1440]
const vehicle = lanWebKit ? 'DEMO 502' : 'DEMO 501'

async function fits(page, width, controls) {
  const geometry = await page.evaluate((selectors) => ({
    viewport: document.documentElement.clientWidth,
    scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    elements: selectors.flatMap((selector) => Array.from(document.querySelectorAll(selector), (node) => {
      const { left, right, width } = node.getBoundingClientRect()
      return { selector, left, right, width }
    })),
  }), controls)
  const location = new URL(page.url()).pathname + ' at ' + width + 'px'
  assert.ok(geometry.scrollWidth <= geometry.viewport + 1, 'Page overflows horizontally: ' + location)
  assert.ok(geometry.elements.length >= controls.length, 'Expected controls missing: ' + location)
  for (const box of geometry.elements) {
    assert.ok(box.width > 0 && box.left >= -1 && box.right <= geometry.viewport + 1,
      box.selector + ' is clipped: ' + location)
  }
}

async function resize(page, controls) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 })
    await fits(page, width, ['.brand-mark', '.nav-link', ...controls])
  }
  console.log(new URL(page.url()).pathname + ' layout: ' + widths.join(' → ') + ' CSS px')
}

async function main() {
  // This script mutates only the disposable, synthetic Compose fixture.
  assert.ok(origin, 'A disposable LAN origin is required for the WebKit check')
  const browser = await (lanWebKit ? webkit : chromium).launch()
  try {
    const page = await browser.newPage({
      viewport: { width: lanWebKit ? 390 : 1440, height: 900 },
      hasTouch: lanWebKit,
      isMobile: lanWebKit,
      timezoneId: 'UTC',
      locale: 'en-CA',
    })
    page.setDefaultTimeout(10_000)
    const open = async (name, heading) => {
      await page.getByRole('link', { name, exact: true }).click()
      await page.getByRole('heading', { name: heading, exact: true }).waitFor()
    }
    const occupied = page.locator('.metric-card').filter({
      has: page.getByText('Occupied', { exact: true }),
    }).locator('.metric-value')
    const expectOccupied = async (value) => {
      await page.getByRole('button', { name: 'Refresh now' }).click()
      await occupied.filter({ hasText: new RegExp('^' + value + '$') }).waitFor()
    }

    await page.goto(origin)
    assert.equal(await page.evaluate(() => window.isSecureContext), !lanWebKit)
    if (lanWebKit) assert.equal(await page.evaluate(() => typeof crypto.randomUUID), 'undefined')
    const logo = page.locator('.topbar img.brand-mark')
    await logo.waitFor()
    await page.waitForFunction(() => document.querySelector('.topbar img.brand-mark')?.naturalWidth === 96)
    const icon = await page.locator('link[rel="icon"]').getAttribute('href')
    assert.equal(icon, '/smart-parking-logo.png')
    await page.getByRole('heading', { name: 'Occupancy by floor' }).waitFor()
    await occupied.filter({ hasText: /^0$/ }).waitFor()
    await resize(page, ['.refresh-button', '.occupancy-content'])

    await open('Reservations', 'Reserve future capacity')
    await page.setViewportSize({ width: 390, height: 900 })
    await page.locator('#reservation-vehicle').fill(vehicle)
    const dateInput = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString().slice(0, 16)
    await page.getByLabel('Arrival window starts').fill(dateInput(10))
    await page.getByLabel('Arrival window ends').fill(dateInput(20))
    await page.getByRole('button', { name: 'Create reservation', exact: true }).click()
    await page.getByText('Reservation confirmed', { exact: true }).waitFor()
    await page.locator('#reservation-search').fill(vehicle)
    await page.getByRole('button', { name: 'Search reservations' }).click()
    const row = page.locator('.reservation-row')
    await row.getByText('CONFIRMED', { exact: true }).waitFor()
    await resize(page, ['#reservation-start', '#reservation-end', '.search-control button',
      '.reservation-row', '.reservation-actions button'])
    await page.setViewportSize({ width: 320, height: 900 })
    await row.getByRole('button', { name: 'Cancel reservation' }).click()
    await row.getByText('CANCELLED', { exact: true }).waitFor()

    await open('Parking operations', 'Entry and exit')
    await page.locator('#entry-vehicle').fill(vehicle)
    await page.getByRole('button', { name: 'Assign space' }).click()
    await page.getByText('Entry recorded', { exact: true }).waitFor()
    await open('Overview', 'Reference tower')
    await expectOccupied('1')
    await open('Parking operations', 'Entry and exit')
    await page.locator('#exit-vehicle').fill(vehicle)
    await page.getByRole('button', { name: 'Complete exit', exact: true }).click()
    await page.getByText('Exit completed', { exact: true }).waitFor()
    const receipt = page.locator('.receipt-summary')
    await receipt.getByText(/^Total .+ CAD$/).waitFor()
    await receipt.getByText(/^Receipt [0-9a-f-]+ · \d+ billing increments$/i).waitFor()
    const operationControls = ['#entry-vehicle', '#exit-vehicle', '.workflow-card button', '.receipt-summary']
    await resize(page, operationControls)
    if (lanWebKit) {
      await page.setViewportSize({ width: 844, height: 390 })
      await fits(page, 844, ['.brand-mark', '.nav-link', ...operationControls])
      await receipt.scrollIntoViewIfNeeded()
      assert.ok(await receipt.isVisible())
      await page.setViewportSize({ width: 390, height: 844 })
      await receipt.scrollIntoViewIfNeeded()
      await fits(page, 390, ['.brand-mark', '.nav-link', ...operationControls])
      console.log('WebKit: checked landscape, scroll to receipt, and return to portrait.')
    }
    await open('Overview', 'Reference tower')
    await expectOccupied('0')
    console.log('Reservation create/search/cancel and ' + vehicle + ' entry, occupancy, exit, and receipt verified.')
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
