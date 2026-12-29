import { test, expect } from '@playwright/test'

test('scrollbar samples stay independent while the settings dialog uses the selected rail', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 })
  await page.goto('/')
  const root = page.locator('html')
  const settings = page.locator('[data-link=settings]')
  const dialog = page.locator('dialog[open]').filter({ has: page.locator('.rails') })
  const samples = dialog.locator('.rails i')
  const readSamples = () => samples.evaluateAll(nodes => nodes.map(node => {
    const style = getComputedStyle(node)
    return {
      name: node.className,
      width: style.width,
      gradient: style.backgroundImage,
      nativeColor: style.getPropertyValue('scrollbar-color'),
    }
  }))

  await settings.click()
  await expect(samples).toHaveCount(3)
  await expect(root).toHaveAttribute('data-rail', 'ribbon')
  const initial = await readSamples()
  expect(initial.map(s => s.name)).toEqual(['ribbon', 'prism', 'line'])
  expect(initial.map(s => s.width)).toEqual(['7px', '7px', '3px'])
  expect(new Set(initial.map(s => s.gradient)).size).toBe(3)
  for (const sample of initial) expect(sample.gradient).toContain('linear-gradient')

  const webkit = await page.evaluate(() => CSS.supports('selector(::-webkit-scrollbar)'))
  if (!webkit) expect(new Set(initial.map(s => s.nativeColor)).size).toBe(3)
  for (const name of ['prism', 'line', 'ribbon', 'line']) {
    const sample = initial.find(s => s.name === name)!
    await dialog.locator(`.rails button:has(i.${name})`).click()
    await expect(root).toHaveAttribute('data-rail', name)
    await expect(dialog.locator('.rails [aria-pressed=true] i')).toHaveClass(name)
    expect(await readSamples()).toEqual(initial)
    if (webkit) {
      const actual = await dialog.evaluate(node => ({
        width: getComputedStyle(node, '::-webkit-scrollbar').width,
        gradient: getComputedStyle(node, '::-webkit-scrollbar-thumb').backgroundImage,
      }))
      expect(actual).toEqual({ width: name === 'line' ? '6px' : '10px', gradient: sample.gradient })
    } else {
      await expect(dialog).toHaveCSS('scrollbar-color', sample.nativeColor)
      await expect(dialog).toHaveCSS('scrollbar-width', name === 'line' ? 'thin' : 'auto')
    }
  }

  await page.reload()
  await expect(root).toHaveAttribute('data-rail', 'line')
  await settings.click()
  await expect(dialog.locator('.rails [aria-pressed=true] i')).toHaveClass('line')
  await page.setViewportSize({ width: 360, height: 720 })
  expect(await readSamples()).toEqual(initial)
})
