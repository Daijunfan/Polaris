import { test, expect } from '@playwright/test'

test.beforeEach(async ({ request }) => {
  await request.post('/__test__/reset')
})

test.afterAll(async ({ request }) => {
  await request.post('/__test__/reset')
})

test('Round 1 核心前端修复：768平板候选库、顶栏居中、清单重命名、返回复位、5人对决、画像校验与移动端热区', async ({ page, request }) => {
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })

  // 预置 5 位候选导师（含 0 评价纯官网导师曾雪云）
  await request.post('/api/workbench/items', {
    data: {
      mentors: [
        { name: '马华东' },
        { name: '芦效峰' },
        { name: '付俊松' },
        { name: '郭燕慧' },
        { name: '曾雪云' },
      ],
    },
  })

  // 1) 1440×900：展开侧栏态模型下拉框不被挤压（>=152px），收起侧栏全宽态三视图居中，欢迎页导出下拉 0 冗余微滚动
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')

  // 展开侧栏（主区 1180px）：模型下拉框宽度 >= 152px，不挤压截断
  await expect(page.locator('.model-pill')).toBeVisible()
  const modelPillExpanded = await page.locator('.model-pill').boundingBox()
  expect(modelPillExpanded.width).toBeGreaterThanOrEqual(152)

  // 收起侧栏（主区 1440px >= 1420px）：三视图胶囊相对主内容区精确居中（偏差 <= 16px）且模型框 >= 152px
  await page.getByRole('button', { name: '收起侧栏', exact: true }).click()
  await expect.poll(async () => {
    return page.evaluate(() => {
      const main = document.querySelector('.chat-main').getBoundingClientRect()
      const nav = document.querySelector('.core-nav').getBoundingClientRect()
      return Math.abs((nav.left + nav.right) / 2 - (main.left + main.right) / 2)
    })
  }).toBeLessThanOrEqual(16)
  const pillCollapsed = await page.locator('.model-pill').boundingBox()
  expect(pillCollapsed.width).toBeGreaterThanOrEqual(152)
  await page.getByRole('button', { name: '展开侧栏', exact: true }).click()
  await expect.poll(async () => page.locator('.sidebar-pane').evaluate(el => Math.round(el.getBoundingClientRect().width))).toBeGreaterThanOrEqual(200)

  // 展开侧栏 + 对话长标题态（右侧 5 控件齐出）：模型框仍 >= 152px 且顶栏 0 溢出 0 重叠
  await page.getByRole('textbox', { name: '向北极星提问' }).fill('请帮我推荐网络空间安全学院不打卡且能实习且培养体验评分高的大模型方向导师')
  await page.getByRole('button', { name: '发送问题' }).click()
  await expect(page.getByRole('button', { name: '导出对话' })).toBeVisible({ timeout: 15000 })
  const chatTopbarCheck = await page.evaluate(() => {
    const pill = document.querySelector('.model-pill').getBoundingClientRect()
    const select = document.querySelector('.model-picker select').getBoundingClientRect()
    const topbar = document.querySelector('.topbar').getBoundingClientRect()
    const right = document.querySelector('.topbar-right').getBoundingClientRect()
    return {
      pillWidth: Math.round(pill.width),
      selectWidth: Math.round(select.width),
      overflowRight: right.right > topbar.right + 1,
      docOverflow: document.documentElement.scrollWidth > window.innerWidth,
    }
  })
  expect(chatTopbarCheck.pillWidth).toBeGreaterThanOrEqual(152)
  expect(chatTopbarCheck.selectWidth).toBeGreaterThanOrEqual(150)
  expect(chatTopbarCheck.overflowRight).toBe(false)
  expect(chatTopbarCheck.docOverflow).toBe(false)
  await page.getByRole('button', { name: '开启新对话' }).click()

  // 欢迎页「导出数据」下拉无 16px 微滚动
  await page.getByRole('button', { name: '快捷导出导师数据' }).click()
  const popoverScroll = await page.locator('.export-menu-popover').evaluate(el => ({
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  }))
  expect(popoverScroll.scrollHeight - popoverScroll.clientHeight).toBeLessThanOrEqual(2)
  await page.keyboard.press('Escape')

  // 择导画像弹窗：中文/超范围阻止保存并给行内提示，合法分数通过
  await page.getByRole('button', { name: '设置我的择导画像' }).click()
  const profileDialog = page.getByRole('dialog', { name: '我的择导画像' })
  const scoreInput = profileDialog.getByLabel('初试分数')
  await scoreInput.fill('三百八')
  await expect(profileDialog.locator('.profile-field-error')).toContainText('0–500')
  await expect(profileDialog.getByRole('button', { name: '保存画像' })).toBeDisabled()
  await scoreInput.fill('550')
  await expect(profileDialog.locator('.profile-field-error')).toContainText('0–500')
  await expect(profileDialog.getByRole('button', { name: '保存画像' })).toBeDisabled()
  await scoreInput.fill('385')
  await expect(profileDialog.locator('.profile-field-error')).toHaveCount(0)
  await profileDialog.getByRole('button', { name: '保存画像' }).click()
  await expect(profileDialog).toHaveCount(0)

  // 设置 → 模型连接切「自定义」清空残留模型名
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const settingsDialog = page.getByRole('dialog', { name: '设置' })
  await settingsDialog.getByRole('button', { name: '本地 Ollama' }).click()
  await expect(settingsDialog.locator('#default-model')).toHaveValue('qwen2.5:7b')
  await settingsDialog.getByRole('button', { name: '自定义' }).click()
  await expect(settingsDialog.locator('#default-model')).toHaveValue('')
  await page.keyboard.press('Escape')

  // 快捷键帮助弹窗更新文案
  await page.getByRole('button', { name: '快捷键' }).click()
  await expect(page.getByRole('dialog', { name: '键盘快捷键' })).toContainText('（聚焦分隔线后）侧栏宽度键盘调节')
  await page.keyboard.press('Escape')

  // 资料与来源弹窗：搜索清空按钮、0结果高度不塌缩、结构化表格来源单搜索框无重复
  await page.getByRole('button', { name: '资料与来源' }).click()
  const srcDialog = page.getByRole('dialog', { name: '资料与来源' })
  await srcDialog.getByRole('textbox', { name: '查找资料来源' }).fill('不存在的测试词xyz')
  await expect(srcDialog).toContainText('没有匹配的来源')
  const emptyHeight = await srcDialog.evaluate(el => el.getBoundingClientRect().height)
  expect(emptyHeight).toBeGreaterThanOrEqual(400)
  await srcDialog.getByRole('button', { name: '清空来源查找' }).click()
  await expect(srcDialog.getByRole('textbox', { name: '查找资料来源' })).toHaveValue('')
  // 打开分班表来源（表格型），确认弹窗内仅有 1 个搜索框且可筛选
  await srcDialog.getByRole('textbox', { name: '查找资料来源' }).fill('分班表')
  const firstTableSource = srcDialog.locator('.source-title-button').first()
  if (await firstTableSource.count()) {
    await firstTableSource.click()
    await expect(srcDialog.locator('.source-data-table')).toBeVisible()
    expect(await srcDialog.locator('.source-search input, .table-search input').count()).toBe(1)
  }
  await page.keyboard.press('Escape')

  // 2) 候选库：空格统一、新建清单 + 重命名清单、自定义清单内隐藏空下拉、添加导师返回态 & 切 Tab 复位、5 人雷达对决不截断 & 纯官网空卡占位
  await page.getByRole('button', { name: '候选库', exact: true }).click()
  const lib = page.locator('.library-page')
  await expect(lib.locator('.workspace-results-heading')).toContainText('5 位导师')

  // 新建清单并加入 1 位导师，然后重命名清单
  await lib.getByRole('button', { name: '新建清单' }).click()
  await lib.locator('#workspace-object-name').fill('原始清单A')
  await lib.getByRole('button', { name: '保存', exact: true }).click()
  await expect(lib.locator('.workspace-lists')).toContainText('原始清单A')

  // 将第一位导师加入该清单，进入清单后无其他可加入清单应隐藏「加入分类清单…」下拉
  await lib.locator('.mentor-tile select').first().selectOption({ label: '原始清单A' })
  await lib.locator('.workspace-list-line > button').first().click()
  await expect(lib.locator('.mentor-tile select')).toHaveCount(0)

  // 点击重命名图标，重命名清单为「冲刺组」
  await lib.getByRole('button', { name: '重命名清单 原始清单A' }).click({ force: true })
  await expect(lib.locator('#workspace-object-name')).toHaveValue('原始清单A')
  await lib.locator('#workspace-object-name').fill('冲刺组')
  await lib.getByRole('button', { name: '保存', exact: true }).click()
  await expect(lib.locator('.workspace-lists')).toContainText('冲刺组')
  await lib.getByRole('button', { name: /全部候选/ }).click()

  // 添加导师子模式：切 Tab 返回候选库自动复位为已收藏视图
  await lib.getByRole('button', { name: '添加导师' }).click()
  await expect(lib.getByRole('button', { name: '返回已收藏' })).toBeVisible()
  await page.getByRole('button', { name: '查看导师', exact: true }).click()
  await page.getByRole('button', { name: '候选库', exact: true }).click()
  await expect(lib.getByRole('button', { name: '添加导师' })).toBeVisible()

  // 5 人雷达对决：1440×900 下第 5 列不截断 + 0 评价纯官网卡片显示占位提示
  await lib.getByRole('button', { name: /雷达对决/ }).click()
  const duelDialog = page.getByRole('dialog', { name: '导师雷达对决与方案快照' })
  await expect(duelDialog).toBeVisible()
  // 勾选第 5 位（确保 5 位全选）
  const chips = duelDialog.locator('.duel-picker-chips .choice-chip')
  const chipCount = await chips.count()
  for (let i = 0; i < chipCount; i++) {
    const pressed = await chips.nth(i).getAttribute('aria-pressed')
    if (pressed !== 'true') await chips.nth(i).click()
  }
  await expect(duelDialog.locator('.duel-person')).toHaveCount(5)
  await expect(duelDialog.locator('.duel-empty-note')).toContainText('暂无学生评价 · 仅收录官网档案')

  const matrixCheck = await duelDialog.locator('.comparison-scroll').evaluate(el => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }))
  expect(matrixCheck.scrollWidth).toBeLessThanOrEqual(matrixCheck.clientWidth + 2)
  await page.keyboard.press('Escape')

  // 候选库评分分布联动仅 1 人时 X 轴强制整数刻度（杜绝 0.2/0.4 小数）
  await lib.locator('.college-bar').filter({ hasText: '计算机' }).click()
  const histTicks = await lib.locator('.workspace-chart svg .chart-axis').allTextContents()
  expect(histTicks.length).toBeGreaterThan(0)
  for (const t of histTicks) {
    expect(t).not.toMatch(/\./)
  }
  await lib.locator('.college-bar').filter({ hasText: '计算机' }).click()

  // 3) 768×1024 平板竖屏候选库（浅色 + 深色）：0 横向溢出、按钮不竖排、姓名不重叠
  await page.setViewportSize({ width: 768, height: 1024 })
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') {
      await page.getByRole('button', { name: '打开对话列表' }).click()
      await page.getByRole('button', { name: '切换为深色模式' }).click()
      await page.getByRole('button', { name: '关闭对话列表' }).click()
    }
    const layout768 = await page.evaluate(() => {
      const vw = window.innerWidth
      const overflow = document.documentElement.scrollWidth > vw
      const summaryBtns = [...document.querySelectorAll('.workspace-summary-actions button')].map(btn => {
        const r = btn.getBoundingClientRect()
        return { text: btn.textContent?.trim(), height: Math.round(r.height), right: Math.round(r.right), vw }
      })
      const tiles = [...document.querySelectorAll('.mentor-tile')].map(tile => {
        const nameBtn = tile.querySelector('.mentor-tile-name')
        const actions = tile.querySelector('.tile-header-actions')
        const nr = nameBtn?.getBoundingClientRect()
        const ar = actions?.getBoundingClientRect()
        const overlap = nr && ar ? (Math.min(nr.right, ar.right) > Math.max(nr.left, ar.left) + 1 && Math.min(nr.bottom, ar.bottom) > Math.max(nr.top, ar.top) + 1) : false
        return { name: nameBtn?.textContent?.trim(), nameHeight: nr ? Math.round(nr.height) : 0, overlap }
      })
      return { overflow, scrollWidth: document.documentElement.scrollWidth, vw, summaryBtns, tiles }
    })
    expect(layout768.overflow, `768 ${theme} overflow`).toBe(false)
    for (const b of layout768.summaryBtns) {
      expect(b.right, `768 ${theme} btn ${b.text} right`).toBeLessThanOrEqual(layout768.vw + 1)
      expect(b.height, `768 ${theme} btn ${b.text} not vertical wrapped`).toBeLessThanOrEqual(52)
    }
    for (const t of layout768.tiles) {
      expect(t.overlap, `768 ${theme} tile ${t.name} overlap`).toBe(false)
      expect(t.nameHeight, `768 ${theme} tile ${t.name} vertical wrap`).toBeLessThanOrEqual(42)
    }
  }

  // 4) 390×844 手机端触控热区 >= 36px（对决条清空按钮 + 档案步进与复制邮箱）
  await page.setViewportSize({ width: 390, height: 844 })
  await lib.locator('.tile-duel-btn').first().click()
  const clearBtnBox = await lib.locator('.workbench-duel-bar-actions .text-button').boundingBox()
  expect(clearBtnBox.height).toBeGreaterThanOrEqual(36)
  expect(clearBtnBox.width).toBeGreaterThanOrEqual(36)

  await page.getByRole('button', { name: '查看导师', exact: true }).click()
  await page.locator('.qs-item-main').first().click()
  const dossier = page.getByRole('dialog', { name: '导师档案' })
  await expect(dossier).toBeVisible()
  const nextStepBox = await dossier.getByRole('button', { name: '下一位导师' }).boundingBox()
  expect(nextStepBox.width).toBeGreaterThanOrEqual(36)
  expect(nextStepBox.height).toBeGreaterThanOrEqual(36)

  expect(errors).toEqual([])
})
