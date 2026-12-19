const assert = require('node:assert/strict')
const { chromium } = require('playwright')

async function capture() {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, timezoneId: 'America/Toronto', locale: 'en-CA' })
    const plate = 'DEMO 501'
    const go = async (label) => page.getByRole('link', { name: label, exact: true }).click()
    const shot = async (name) => {
      await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0) })
      await page.screenshot({ path: process.env.RUNNER_TEMP + '/dashboard-screenshots/' + name + '.jpg',
        type: 'jpeg', quality: 86, fullPage: true, animations: 'disabled' })
    }
    await page.goto('http://localhost:5173/')
    await page.getByRole('heading', { name: 'Occupancy by floor' }).waitFor()
    await page.waitForFunction(() => document.querySelector('.topbar img.brand-mark')?.naturalWidth === 96)

    await go('Reservations')
    const localDate = async (minutes) => page.evaluate((offset) => {
      const date = new Date(Date.now() + offset * 60_000)
      return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
    }, minutes)
    await page.locator('#reservation-vehicle').fill(plate)
    await page.getByLabel('Arrival window starts').fill(await localDate(10))
    await page.getByLabel('Arrival window ends').fill(await localDate(45))
    await page.getByRole('button', { name: 'Create reservation', exact: true }).click()
    await page.getByText('Reservation confirmed', { exact: true }).waitFor()
    await page.locator('#reservation-search').fill(plate)
    await page.getByRole('button', { name: 'Search reservations' }).click()
    await page.locator('.reservation-row').getByText('CONFIRMED', { exact: true }).waitFor()
    await shot('reservations')
    await page.getByRole('button', { name: 'Cancel reservation' }).click()
    await page.locator('.reservation-row').getByText('CANCELLED', { exact: true }).waitFor()

    await go('Parking operations')
    await page.locator('#entry-vehicle').fill(plate)
    await page.getByRole('button', { name: 'Assign space' }).click()
    await page.getByText('Entry recorded', { exact: true }).waitFor()
    const assigned = await page.locator('.space-assignment').innerText()
    assert.match(assigned, /^Floor .*Zone .*Space /)

    await go('Overview')
    await page.getByRole('button', { name: 'Refresh now' }).click()
    const occupied = page.locator('.metric-card').filter({ has: page.getByText('Occupied', { exact: true }) })
    await occupied.locator('.metric-value').filter({ hasText: /^1$/ }).waitFor()
    await shot('overview')

    await go('Parking operations')
    await page.locator('#exit-vehicle').fill(plate)
    await page.getByRole('button', { name: 'Complete exit', exact: true }).click()
    await page.getByText('Exit completed', { exact: true }).waitFor()
    const receipt = page.locator('.receipt-summary')
    await receipt.getByText(/^Total .+ CAD$/).waitFor()
    await receipt.getByText(/^Receipt [0-9a-f-]+ · \d+ billing increments$/i).waitFor()
    assert.equal(await page.locator('.space-assignment').innerText(), assigned)
    await shot('entry-exit')
    console.log('Verified synthetic reservation, occupied overview, and matching assigned space and receipt.')
  } finally {
    await browser.close()
  }
}
capture().catch(error => { console.error(error); process.exitCode = 1 })
