import { test, expect, registerTestAdmin, adminApi, noPageOverflow, adminOrigin } from './fixtures'

test.use({ baseURL: adminOrigin, ignoreHTTPSErrors: true })
test.beforeEach(async ({ page, context }) => { await registerTestAdmin(page, context) })

test('Accolades can be added, validated, saved and reloaded from the admin menu', async ({ page }, testInfo) => {
  if (await page.getByRole('button', { name: '관리 메뉴 열기' }).isVisible()) await page.getByRole('button', { name: '관리 메뉴 열기' }).click()
  await page.getByRole('button', { name: '수상 실적', exact: true }).click()
  await expect(page.getByRole('heading', { name: '수상 실적', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: /^2026년/ })).toBeVisible()
  await expect(page.getByRole('button', { name: '수상 실적 저장' })).toBeDisabled()

  await page.getByLabel('연도', { exact: true }).fill('2027')
  await page.getByRole('button', { name: '연도 추가' }).click()
  await expect(page.getByRole('heading', { name: /^2027년/ })).toBeVisible()
  // The new card is first and focused, so typing starts on its name.
  await expect(page.getByLabel('대회명').first()).toBeFocused()
  await page.getByLabel('대회명').first().fill('QA 가상 투자대회')
  await page.getByLabel('수상 내역').first().fill('대상 · 우수상')
  await page.getByLabel('출처 링크 (선택)').first().fill('http://example.com/news')
  await page.getByRole('button', { name: '수상 실적 저장' }).click()
  await expect(page.getByRole('alert')).toContainText('https://')
  await page.getByLabel('출처 링크 (선택)').first().fill('https://example.com/news')
  await page.getByRole('button', { name: '수상 실적 저장' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: '확인', exact: true }).click()
  await expect(page.getByRole('status')).toContainText('저장했습니다')
  await expect(page.getByRole('button', { name: '수상 실적 저장' })).toBeDisabled()
  await noPageOverflow(page)
  await page.screenshot({ path: testInfo.outputPath('awards-saved.png'), fullPage: false })

  const saved = await adminApi(page, '/cms/awards')
  expect(saved.pending).toBe(true)
  expect(saved.awards.groups[0]).toEqual({ year: '2027', awards: [{ title: 'QA 가상 투자대회', result: '대상 · 우수상', source: 'https://example.com/news' }] })

  await page.reload()
  await expect(page.getByRole('heading', { name: /^2027년/ })).toBeVisible()
  await expect(page.getByLabel('대회명').first()).toHaveValue('QA 가상 투자대회')
  await expect(page.getByText('사이트 반영을 기다리고 있어요')).toBeVisible()

  // Unsaved edits are guarded like the other editors.
  await page.getByLabel('수상 내역').first().fill('대상')
  if (await page.getByRole('button', { name: '관리 메뉴 열기' }).isVisible()) await page.getByRole('button', { name: '관리 메뉴 열기' }).click()
  await page.getByRole('button', { name: '모집 안내', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toContainText('저장하지 않은 변경')
})
