const moduleBoard = (() => {
  const dayMs = 86400000
  const key = (t) => new Date(t + 8 * 3600000).toISOString().slice(0, 10)
  const clock = (t) =>
    new Date(t + 8 * 3600000).toISOString().slice(5, 16).replace('-', '/').replace('T', ' ')
  // Standard rates from the local 2026-11-29 price table, 80% input and 20% output.
  const priceTable = {
    rates: {
      'claude-fable-5-2': 14.4,
      'claude-fable-5': 18.0,
      'claude-opus-5-5': 7.2,
      'claude-opus-5': 9.0,
      'claude-opus-4-8': 9.0,
      'claude-opus-4-7': 9.0,
      'claude-sonnet-5-5': 3.6,
      'claude-sonnet-5': 3.6,
      'claude-sonnet-4-6': 5.4,
      'claude-haiku-5-5': 0.18,
      'claude-haiku-5-5@long': 0.9,
      'claude-haiku-4-5': 1.8,
      'gpt-6.2-astra': 14.4,
      'gpt-6.2-sol': 3.6,
      'gpt-6.1-sol': 3.6,
      'gpt-6-luna': 0.18,
      'gpt-5.6-luna': 0.4,
      'gpt-5.6-terra': 4.0,
      'gpt-5.5': 10.0,
      'gpt-5.4': 5.0,
      'gemini-3.8-flash': 1.35,
      'gemini-4-neon': 5.4,
      'gemini-4-hydrogen': 2.7,
      'gemini-4-argon': 3.6,
    },
    aliases: [
      ['gemini-3\\.8-flash.*', 'gemini-3.8-flash'],
      ['gemini-flash-worker.*', 'gemini-3.8-flash'],
      ['gemini-4-neon.*', 'gemini-4-neon'],
      ['gemini-pro-orchestrator-neon.*', 'gemini-4-neon'],
      ['gemini-4-hydrogen.*', 'gemini-4-hydrogen'],
      ['gemini-4-argon.*', 'gemini-4-argon'],
      ['(claude-[a-z]+-\\d-\\d)-(?:low|medium|high|xhigh)', '$1'],
    ],
  }
  function rateFor(model) {
    const alias = priceTable.aliases.find(([pattern]) => new RegExp('^' + pattern + '$').test(model))
    const canonical = alias ? model.replace(new RegExp('^' + alias[0] + '$'), alias[1]) : model
    return Object.hasOwn(priceTable.rates, canonical) ? priceTable.rates[canonical] : null
  }
  const hours = (w) => (w?.resetsAt ? (w.resetsAt - Date.now()) / 3600000 : null)
  const balance = (name, week, brief) => ({
    name,
    remaining: week?.remaining ?? null,
    short: brief?.remaining ?? null,
    hoursLeft: hours(week),
    shortLeft: hours(brief),
    reset: week?.resetsAt ? clock(week.resetsAt) : '—',
    shortReset: brief?.resetsAt ? clock(brief.resetsAt) : '—',
  })
  function prepare(snapshot, history, usage) {
    const today = key(Date.now())
    const end = Date.parse(today + 'T00:00:00Z')
    days = Array.from({ length: 30 }, (_, i) => key(end - (30 - i) * dayMs))
    range = md(days[0]) + ' – ' + md(days.at(-1))
    const dailyUsage = new Map(
      (usage?.days || [])
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d?.d) && d.d < today && d.d >= key(end - 180 * dayMs))
        .map((d) => [d.d, d.a]),
    )
    const entries = snapshot.accounts
    const rows = (history?.rows || []).filter(Array.isArray)
    const keys = history?.keys || []
    accounts = entries.map((entry) => {
      const name = entry.name
      const windows = entry.windows || []
      const windowFor = (period) =>
        windows.find((w) => w.label === 'Gemini · ' + period) ||
        windows.find((w) => w.label === period) ||
        windows.find((w) => w.label.endsWith(' · ' + period))
      const week = windowFor('每週'),
        brief = windowFor('5 小時')
      const periodLabel = week?.label || (name === 'Google AI Pro' ? 'Gemini · 每週' : '每週')
      const column = keys.indexOf(name + '|' + periodLabel) + 1
      const daily = new Map(),
        cycles = [],
        hourly = Array.from({ length: 7 }, () => Array(24).fill(null))
      let previous = null
      if (column)
        for (const row of rows) {
          const [time] = row,
            value = row[column]
          if (!Number.isFinite(value) || value < 0 || value > 100 || !Number.isFinite(time)) continue
          const date = key(time)
          if (previous) {
            const gap = (time - previous.time) / 3600000
            if (gap >= 0 && gap <= 8 && value - previous.value >= 5)
              cycles.push([date, previous.value, +gap.toFixed(1)])
            if (gap >= 0 && gap <= 24 && date >= days[0] && date < today) {
              const drop = Math.max(0, previous.value - value)
              daily.set(date, (daily.get(date) || 0) + drop)
              if (gap <= 2) {
                const local = new Date(time + 8 * 3600000)
                const line = hourly[(local.getUTCDay() + 6) % 7],
                  hour = local.getUTCHours()
                line[hour] = (line[hour] || 0) + drop
              }
            }
          }
          previous = { time, value }
        }
      const records = days.map((d) => dailyUsage.get(d)?.[name])
      const models = new Map()
      for (const record of records)
        for (const [label, vec] of Object.entries(record?.m || {})) {
          const model = label.split('@')[0]
          models.set(model, (models.get(model) || 0) + vec[1])
          rates[model] = rateFor(model)
        }
      return {
        ...balance(name === 'Google AI Pro' ? 'Gemini' : name, week, brief),
        daily: days.map((d) => daily.get(d) ?? null),
        hourly,
        cycles: cycles.slice(-5),
        models: [...models],
        tokens: records.map((r) => r?.tok ?? null),
        cost: records.map((r) => r?.usd ?? null),
      }
    })
    // 「剩餘額度」專用的列：Google 帳戶另有一組 Claude / GPT-OSS 額度，其他模組仍以帳戶為單位
    balances = accounts.flatMap((a, i) => {
      const pool = (period) => entries[i].windows?.find((w) => w.label === 'Claude / GPT-OSS · ' + period)
      const week = pool('每週'),
        brief = pool('5 小時')
      const own = { ...a, color: colors[i] }
      return week || brief ? [own, { ...balance('Claude / GPT-OSS', week, brief), color: colors[i] }] : [own]
    })
    monthData = {}
    const first = [...dailyUsage.keys()].sort()[0] || days[0]
    for (let t = Date.parse(first.slice(0, 7) + '-01T00:00:00Z'); t < end; t += dayMs) {
      const date = key(t),
        month = date.slice(0, 7)
      if (!monthData[month]) monthData[month] = []
      monthData[month].push(entries.map((a) => dailyUsage.get(date)?.[a.name]?.tok ?? null))
    }
    months = Object.keys(monthData)
    if (!months.includes(selectedMonth)) selectedMonth = months.at(-1)
  }
  let accounts = [],
    balances = [],
    days = [],
    range = '',
    monthData = {},
    months = [],
    selectedMonth
  const rates = Object.create(null)

  const $ = (id) => document.getElementById(id)
  const titles = [
    '剩餘額度',
    '用量走勢',
    '重置前剩餘',
    '每週利用率',
    '帳戶使用分布',
    '24 小時分布',
    '週比與月比',
    '模型使用占比',
    '活躍日曆',
    'Token 趨勢',
    'API 等值累計',
    '進度刻度',
    '週期利用率對照',
    '週間使用熱圖',
    '耗盡預測',
  ]
  const colors = ['#4182cf', '#23998b', '#9575ce', '#db9452']
  const sum = (values) => values.reduce((a, b) => a + (b ?? 0), 0)
  const fmt = (n) => (n == null ? '—' : n.toLocaleString('zh-TW', { maximumFractionDigits: 1 }))
  const short = (n) =>
    n == null ? '—' : Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
  const md = (d) => d.slice(5).replace('-', '/')
  const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
  const tip = (s) => 'data-tip="' + esc(s) + '" tabindex="0"'
  const clamp = (x) => Math.min(100, Math.max(0, x))
  const heat = (v, max) =>
    v == null
      ? ''
      : 'background:color-mix(in srgb,var(--accent) ' +
        (7 + (93 * v) / Math.max(max, 0.01)) +
        '%,var(--soft));color:' +
        (v / max > 0.62 ? 'white' : 'var(--ink)')
  const label = ['一', '二', '三', '四', '五', '六', '日']
  const cards = []
  for (let i = 0; i < titles.length; i++) {
    if (!titles[i]) continue
    const card = document.createElement('section')
    card.dataset.module = i
    card.className = 'card'
    card.innerHTML =
      '<div class="title"><h2>' +
      titles[i] +
      '</h2><div class="row"><b></b></div></div><div class="chart"></div><footer></footer><button class="handle" aria-label="調整尺寸" title="拖曳調整尺寸"></button>'
    const grip = card.querySelector('.handle')
    function resize(w, h) {
      card.style.setProperty('--w', Math.min($('board').clientWidth, Math.max(248, w)) + 'px')
      card.style.setProperty('--h', Math.max(178, Math.min(620, h)) + 'px')
    }
    grip.onpointerdown = (e) => {
      e.preventDefault()
      grip.setPointerCapture(e.pointerId)
      const { width, height } = card.getBoundingClientRect()
      grip.onpointermove = (m) => resize(width + (m.clientX - e.clientX), height + m.clientY - e.clientY)
      grip.onlostpointercapture = () => (grip.onpointermove = null)
    }
    grip.onkeydown = (e) => {
      if (e.key.startsWith('Arrow')) {
        e.preventDefault()
        resize(
          card.offsetWidth + ({ ArrowRight: 16, ArrowLeft: -16 }[e.key] || 0),
          card.offsetHeight + ({ ArrowUp: -16, ArrowDown: 16 }[e.key] || 0),
        )
      }
    }
    $('board').append(card)
    cards[i] = card
  }
  function layout() {
    $('empty').hidden = chosen.length > 0
    cards.forEach((card, i) => {
      card.style.order = chosen.indexOf(i)
      card.hidden = !chosen.includes(i)
    })
  }
  function put(i, body, left, right, tag) {
    const c = cards[i]
    c.querySelector('.chart').innerHTML = body
    const footer = c.querySelector('footer')
    if ([0, 2, 8, 11, 12, 14].includes(i) || (i === 9 && unit === 3)) {
      c.querySelector('h2').dataset.tip = [left, right].filter(Boolean).join(' · ')
      right = ''
      if (i !== 8) left = ''
    }
    footer.innerHTML = '<span>' + left + '</span><span>' + right + '</span>'
    footer.hidden = !left && !right && ![1, 3, 9].includes(i)
    c.querySelector('.title b').textContent = tag ?? ''
  }
  function rank(name, value, text, info, color = 'var(--accent)', marker = null) {
    return (
      '<div class="rank" ' +
      tip(info) +
      '><span>' +
      esc(name) +
      '</span><span class="module-track" style="--c:' +
      color +
      '"><i style="width:' +
      clamp(value) +
      '%"></i>' +
      (marker == null ? '' : '<em style="left:' + clamp(marker) + '%"></em>') +
      '</span><strong>' +
      text +
      '</strong></div>'
    )
  }
  function tile(v, max, info, text = '') {
    return (
      '<div class="tile ' +
      (v == null ? 'na' : '') +
      '" style="' +
      heat(v, max) +
      '" ' +
      tip(info) +
      '>' +
      text +
      '</div>'
    )
  }
  const observed = (values) => (values.some((v) => v != null) ? sum(values) : null)
  const full = (v) => (v == null ? '無紀錄' : v.toLocaleString('zh-TW'))
  const rows = (fn) => accounts.map(fn).join('')
  function remainingPanel() {
    const cell = (a, shortWindow) => {
      const pct = shortWindow ? a.short : a.remaining
      const left = shortWindow ? a.shortLeft : a.hoursLeft
      if (pct == null) return '<div class="balance">—</div>'
      const marker = clamp((left / (shortWindow ? 5 : 168)) * 100)
      const reset = shortWindow ? a.shortReset : a.reset
      const desc =
        a.name +
        ' · ' +
        (shortWindow ? '5 小時' : '每週') +
        '剩餘 ' +
        fmt(pct) +
        '%\n' +
        (left == null ? '尚無重置時間' : '時間剩餘 ' + fmt(marker) + '% · ' + reset + ' 重置')
      return (
        '<div class="balance" ' +
        tip(desc) +
        '><b>' +
        Math.round(pct) +
        '%</b><span class="module-track" style="--c:' +
        a.color +
        '"><i style="width:' +
        pct +
        '%"></i>' +
        (left > 0 ? '<em style="left:' + marker + '%"></em>' : '') +
        '</span></div>'
      )
    }
    put(
      0,
      '<div class="balances"><span></span><small>5 小時</small><small>每週</small>' +
        balances.map((a) => '<span>' + esc(a.name) + '</span>' + cell(a, true) + cell(a, false)).join('') +
        '</div>',
      '色條＝剩餘額度',
      '刻度＝剩餘時間',
      '',
    )
  }
  const legend = (missing) =>
    rows(
      (a, i) =>
        '<span ' +
        tip(a.name + (missing[i] ? ' · 無紀錄' : '')) +
        '><i class="dot" style="--c:' +
        (missing[i] ? 'var(--line)' : colors[i]) +
        '"></i>' +
        esc(a.name.replace('ChatGPT', 'GPT')) +
        (missing[i] ? ' —' : '') +
        '</span>',
    )
  function controls(key, options, index) {
    return (
      '<div class="group" data-group="' +
      key +
      '">' +
      options
        .map(
          (s, i) =>
            '<button data-option="' +
            i +
            '" aria-pressed="' +
            (index === i) +
            '" class="' +
            (index === i ? 'on' : '') +
            '">' +
            s +
            '</button>',
        )
        .join('') +
      '</div>'
    )
  }
  function chart(id, labels, values, format, options = {}) {
    const n = labels.length
    const stacked = options.stack
    const sums = labels.map((_, j) => observed(values.map((row) => row[j])))
    if (!sums.some((v) => v != null)) {
      put(id, (options.bar || '') + '<small>這段期間沒有可用紀錄</small>', '', '', options.tag || '')
      return
    }
    const max = options.max || Math.max(0.001, ...(stacked ? sums : values.flat()))
    const x = (j) => (n === 1 ? 150 : 3 + (294 * j) / (n - 1))
    const y = (v) => 96 - (90 * v) / max
    const base = Array(n).fill(0)
    const missing = values.map((row) => row.every((v) => v == null))
    let ink = ''
    values.forEach((row, i) => {
      const color = colors[i]
      if (stacked) {
        const top = base.map((b, j) => b + (row[j] ?? 0))
        for (let j = 1; j < n; j++) {
          if (sums[j] == null || sums[j - 1] == null) continue
          const coords = [
            [j - 1, base[j - 1]],
            [j - 1, top[j - 1]],
            [j, top[j]],
            [j, base[j]],
          ]
          ink +=
            '<polygon fill="' +
            color +
            '" points="' +
            coords.map(([k, v]) => x(k) + ',' + y(v)).join(' ') +
            '"/>'
        }
        top.forEach((v, j) => (base[j] = v))
      } else {
        row.forEach((v, j) => {
          if (v == null) return
          if (row[j - 1] != null)
            ink +=
              '<line x1="' +
              x(j - 1) +
              '" y1="' +
              y(row[j - 1]) +
              '" x2="' +
              x(j) +
              '" y2="' +
              y(v) +
              '" stroke="' +
              color +
              '" stroke-width="1.8" vector-effect="non-scaling-stroke"/>'
          ink +=
            '<circle cx="' +
            x(j) +
            '" cy="' +
            y(v) +
            '" r="' +
            (n < 12 ? 2.5 : 1.4) +
            '" fill="' +
            color +
            '"/>'
        })
      }
    })
    const details = labels
      .map((name, j) => {
        const info = [name]
        if (!options.cycles) info.push('已記錄合計  ' + (sums[j] == null ? '無紀錄' : format(sums[j])))
        accounts.forEach((a, i) =>
          info.push(
            a.name +
              '  ' +
              (values[i][j] == null ? '無紀錄' : format(values[i][j])) +
              (options.cycles ? ' · ' + md(a.cycles[j - (5 - a.cycles.length)][0]) : ''),
          ),
        )
        return '<div ' + tip(info.join('\n')) + '></div>'
      })
      .join('')
    const ticks = [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, arr) => arr.indexOf(v) === i)
    const axis =
      '<div class="xaxis">' +
      ticks
        .map((j) => '<small style="left:' + x(j) / 3 + '%">' + esc(labels[j].split(' · ')[0]) + '</small>')
        .join('') +
      '</div>'
    const graph =
      '<div class="line graph"><svg viewBox="0 0 300 100" preserveAspectRatio="none"><path d="M3 96H297 M3 51H297 M3 6H297" stroke="var(--line)" fill="none"/>' +
      ink +
      '</svg><div class="hits">' +
      details +
      '</div></div>'
    put(id, (options.bar || '') + graph + axis, '', '', options.tag || '')
    cards[id].querySelector('footer').innerHTML = legend(missing)
  }
  let stackMetric = 0,
    stackSpan = 1,
    unit = 0
  function stackedArea() {
    const length = stackSpan ? 30 : 7
    const values = accounts.map((a) => [a.daily, a.cost, a.tokens][stackMetric].slice(-length))
    const format = [(v) => fmt(v) + ' 點', (v) => '$' + v.toFixed(2), full][stackMetric]
    const bar =
      '<div class="row tokenControls">' +
      controls('metric', ['額度', '金額', 'Token'], stackMetric) +
      controls('span', ['7 天', '30 天'], stackSpan) +
      '</div>'
    chart(1, days.slice(-length).map(md), values, format, {
      stack: true,
      bar,
      tag: ['百分點', 'API 等值 USD', '含快取'][stackMetric],
    })
  }
  function tokenChart() {
    const month = monthData[selectedMonth]
    const totals = accounts.map((_, i) => observed(month.map((r) => r[i])))
    const bar =
      '<div class="row tokenControls">' +
      controls('unit', ['日', '週', '月', '排名'], unit) +
      '<select aria-label="Token 月份" ' +
      (unit === 2 ? 'style="visibility:hidden"' : '') +
      '>' +
      months
        .map(
          (m) =>
            '<option value="' +
            m +
            '" ' +
            (m === selectedMonth ? 'selected' : '') +
            '>' +
            Number(m.slice(5)) +
            ' 月</option>',
        )
        .join('') +
      '</select></div>'
    if (unit === 3) {
      put(9, bar + tokenBars(totals, month), '月累計 · 含快取', '依總量排序', short(sum(totals)))
    } else {
      const groups = new Map()
      const source = unit === 2 ? months : [selectedMonth]
      for (const m of source)
        monthData[m].forEach((row, i) => {
          const day = m + '-' + String(i + 1).padStart(2, '0')
          const d = new Date(day + 'T00:00:00Z')
          const monday = new Date(+d - ((d.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10)
          const key = unit === 0 ? day : unit === 1 ? monday : m
          if (!groups.has(key)) groups.set(key, [])
          groups.get(key).push({ day, row })
        })
      const buckets = [...groups.values()]
      const labels = buckets.map((group) => {
        const first = md(group[0].day),
          last = md(group.at(-1).day)
        const n = group.filter((g) => observed(g.row) != null).length
        if (unit === 2) return Number(first.slice(0, 2)) + '月 · ' + n + ' 天有紀錄'
        return unit === 1 ? first + ' · 至 ' + last + '，' + n + ' 天有紀錄' : first
      })
      const values = accounts.map((_, i) => buckets.map((g) => observed(g.map((v) => v.row[i]))))
      chart(9, labels, values, full, { bar, tag: unit === 2 ? '含部分月份' : short(sum(totals)) + ' 合計' })
    }
    cards[9].querySelector('select').onchange = (e) => {
      selectedMonth = e.target.value
      tokenChart()
      save()
    }
    cards[9]
      .querySelector('.title b')
      .setAttribute(
        'data-tip',
        '本機 Token，含快取。週一分週，僅計選取月份內的天數。月視圖包含未滿月資料。',
      )
  }
  $('board').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-option]')
    if (!btn) return
    const n = Number(btn.dataset.option)
    const key = btn.parentElement.dataset.group
    if (key === 'unit') {
      unit = n
      tokenChart()
    } else {
      if (key === 'metric') stackMetric = n
      else stackSpan = n
      stackedArea()
    }
    save()
  })
  function modelShares() {
    const shades = ['#d9e7fa', '#a6c8f2', '#649ee1', '#326cb6', '#163e78']
    const body = accounts
      .map((a) => {
        const total = sum(a.tokens)
        const parts = a.models.map(([m, v]) => ({ m, v, rate: rates[m] })).sort((a, b) => b.rate - a.rate)
        const bars = parts
          .map(({ m, v, rate }) => {
            const level = rate == null ? -1 : [1, 3, 6, 12, Infinity].findIndex((t) => rate < t)
            const note =
              m +
              '\n' +
              fmt((100 * v) / total) +
              '% · ' +
              full(v) +
              ' tokens\n' +
              (level < 0 ? '未定價' : '費率 ' + (level + 1) + '/5 · $' + fmt(rate) + '／百萬 tokens') +
              '\n輸入 80% + 輸出 20% · 11/29 價格表'
            return (
              '<i ' +
              tip(note) +
              ' style="flex:' +
              v +
              ';background:' +
              (shades[level] || 'var(--line)') +
              '"></i>'
            )
          })
          .join('')
        return (
          '<div class="mini"><span>' +
          esc(a.name) +
          '</span><div class="strip prices">' +
          (bars || '<small>無紀錄</small>') +
          '</div></div>'
        )
      })
      .join('')
    put(
      7,
      '<div class="multi">' + body + '</div>',
      'Token 占比',
      '低 ' + shades.map((c) => '<i class="shade" style="background:' + c + '"></i>').join('') + ' 高',
      'API 費率',
    )
  }
  function calendar() {
    const offset = (new Date(days[0] + 'T00:00:00Z').getUTCDay() + 6) % 7
    const totals = days.map((_, i) => observed(accounts.map((a) => a.daily[i])))
    const grid =
      '<div class="grid calendar" style="grid-template-columns:repeat(7,minmax(0,1fr))">' +
      label.map((l) => '<small style="text-align:center">' + l + '</small>').join('') +
      '<i></i>'.repeat(offset) +
      days
        .map((d, i) =>
          tile(
            totals[i],
            Math.max(...totals),
            md(d) +
              ' · 合計 ' +
              fmt(totals[i]) +
              ' 點\n' +
              accounts.map((a) => a.name + '  ' + fmt(a.daily[i]) + ' 點').join('\n'),
            Number(d.slice(-2)),
          ),
        )
        .join('') +
      '</div>'
    put(8, grid, range, '深色＝消耗多', '合計百分點')
  }

  const bubble = $('tip')
  function show(e) {
    const node = e.target.closest('[data-tip]')
    if (!node) {
      bubble.hidden = true
      return
    }
    const box = node.getBoundingClientRect()
    bubble.textContent = node.dataset.tip
    bubble.hidden = false
    const x = e.clientX || box.left,
      y = e.clientY || box.bottom
    bubble.style.left = Math.max(6, Math.min(innerWidth - bubble.offsetWidth - 8, x + 12)) + 'px'
    bubble.style.top =
      (y + bubble.offsetHeight + 18 < innerHeight ? y + 12 : Math.max(5, y - bubble.offsetHeight - 10)) +
      'px'
  }
  for (const event of ['pointermove', 'pointerdown', 'focusin']) document.addEventListener(event, show)
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') bubble.hidden = true
  })
  document.addEventListener('focusout', () => (bubble.hidden = true))
  window.addEventListener('scroll', () => (bubble.hidden = true))
  const defaults = [0, 1]
  const prefsKey = 'quota-widget-layout-v1'
  let prefs = {}
  try {
    prefs = JSON.parse(localStorage.getItem(prefsKey)) || {}
  } catch {}
  let chosen = Array.isArray(prefs.chosen) ? prefs.chosen.filter((i) => cards[i]) : defaults.slice()
  let sizes = prefs.sizes || {}
  function save() {
    try {
      localStorage.setItem(prefsKey, JSON.stringify({ chosen, sizes, unit, stackMetric, stackSpan }))
    } catch {
      $('saveState').textContent = '僅本次有效'
    }
  }
  if ([0, 1, 2, 3].includes(prefs.unit)) unit = prefs.unit
  if ([0, 1, 2].includes(prefs.stackMetric)) stackMetric = prefs.stackMetric
  if ([0, 1].includes(prefs.stackSpan)) stackSpan = prefs.stackSpan

  function tokenBars(totals, rows) {
    const max = Math.max(1, ...totals)
    return (
      '<div class="tokenBars">' +
      totals
        .map((v, i) => ({ v, i }))
        .sort((a, b) => (b.v ?? -1) - (a.v ?? -1))
        .map(({ v, i }) => {
          const name = accounts[i].name
          const count = rows.filter((row) => row[i] != null).length
          const note =
            v == null
              ? '這台 Mac 無紀錄'
              : full(v) +
                ' tokens · ' +
                count +
                ' 天\n已記錄總量占比 ' +
                fmt((100 * v) / (sum(totals) || 1)) +
                '%'
          return rank(
            name,
            (v / max) * 100,
            v == null ? '無紀錄' : short(v),
            name + ' · ' + selectedMonth + '\n' + note,
            colors[i],
          )
        })
        .join('') +
      '</div>'
    )
  }
  function allCharts() {
    const rows = (fn) => accounts.map(fn).join('')
    const series = (fn) =>
      '<div class="multi">' +
      rows(
        (a, i) =>
          '<div class="mini"><span>' +
          esc(a.name) +
          '</span><div class="strip">' +
          fn(a, i) +
          '</div></div>',
      ) +
      '</div>'
    function sequence(a, values, describe, max = 100) {
      return values.map((v, k) => tile(v, max, a.name + ' · ' + describe(v, k))).join('')
    }
    function cycles(a, used) {
      return a.cycles
        .map(([d, v, g]) =>
          tile(
            used ? 100 - v : v,
            100,
            a.name +
              ' · ' +
              md(d) +
              '\n回升前剩 ' +
              fmt(v) +
              '% · 使用 ' +
              fmt(100 - v) +
              '%\n相隔 ' +
              g +
              ' 小時',
            Math.round(used ? 100 - v : v) + '%',
          ),
        )
        .join('')
    }
    remainingPanel()
    stackedArea()
    tokenChart()
    modelShares()
    calendar()
    const totals = accounts.map((a) => sum(a.daily)),
      all = sum(totals)
    put(
      4,
      rows((a, i) =>
        rank(
          a.name,
          all ? (totals[i] / all) * 100 : 0,
          fmt(all ? (totals[i] / all) * 100 : 0) + '%',
          a.name + ' · ' + fmt(totals[i]) + ' 點',
          colors[i],
        ),
      ),
      range,
      '週額度下降占比',
      '',
    )
    put(
      11,
      rows((a, i) =>
        rank(
          a.name,
          a.remaining,
          a.remaining == null ? '—' : fmt(a.remaining) + '%',
          a.name + ' · ' + a.reset + ' 重置',
          colors[i],
          a.hoursLeft > 0 ? (a.hoursLeft / 168) * 100 : null,
        ),
      ),
      '週額度剩餘',
      '刻度＝理論剩餘',
      '',
    )
    put(
      12,
      series((a) =>
        sequence(
          a,
          Array(5 - a.cycles.length)
            .fill(null)
            .concat(a.cycles.map((c) => 100 - c[1])),
          (v, k) =>
            (v == null ? '無紀錄' : md(a.cycles[k - (5 - a.cycles.length)][0])) +
            ' · 推估使用 ' +
            fmt(v) +
            '%',
        ),
      ),
      '近 5 期',
      '舊 → 新',
      '',
    )
    put(
      2,
      series((a) => cycles(a, false)),
      '回升前剩餘 · 推估',
      '舊 → 新',
      '',
    )
    chart(
      3,
      ['前四期', '前三期', '前兩期', '前一期', '最近一期'],
      accounts.map((a) =>
        Array(5 - a.cycles.length)
          .fill(null)
          .concat(a.cycles.map((c) => 100 - c[1])),
      ),
      (v) => fmt(v) + '%',
      { max: 100, cycles: true, tag: '回升前估計' },
    )
    const hourly = accounts.map((a) =>
      Array.from({ length: 24 }, (_, h) => observed(a.hourly.map((row) => row[h]))),
    )
    const hourMax = Math.max(1, ...hourly.flat())
    put(
      5,
      series((a, i) =>
        sequence(a, hourly[i], (v, h) => h + ' 時 · ' + (v == null ? '無採樣' : fmt(v) + ' 點'), hourMax),
      ),
      range,
      '00 → 23 時',
      '',
    )
    const costs = accounts.map((a) => observed(a.cost))
    const high = Math.max(1, ...costs)
    put(
      10,
      rows((a, i) =>
        rank(
          a.name,
          (costs[i] / high) * 100,
          costs[i] == null ? '無紀錄' : '$' + fmt(costs[i]),
          a.name +
            ' · ' +
            range +
            '\n' +
            (costs[i] == null
              ? '本機無紀錄'
              : 'API 等值 $' +
                costs[i].toFixed(2) +
                ' · ' +
                a.cost.filter((v) => v != null).length +
                ' 天'),
          colors[i],
        ),
      ),
      range,
      'USD',
      '',
    )
    const heatMax = Math.max(...accounts.flatMap((a) => a.hourly.flat()))
    put(
      13,
      '<div class="heatFour">' +
        rows(
          (a, i) =>
            '<div><small>' +
            esc(a.name) +
            '</small><div class="weekGrid">' +
            a.hourly
              .map((row, j) =>
                sequence(
                  a,
                  row,
                  (v, h) => '週' + label[j] + ' ' + h + ' 時 · ' + (v == null ? '無採樣' : fmt(v) + ' 點'),
                  heatMax,
                ),
              )
              .join('') +
            '</div></div>',
        ) +
        '</div>',
      '週一 → 週日',
      '00 → 23 時',
      '',
    )
    put(
      14,
      rows((a, i) => {
        const recent = a.daily.slice(-7).filter((v) => v != null)
        const rate = sum(recent) / recent.length
        const remain = a.remaining - (rate * a.hoursLeft) / 24
        const early = a.hoursLeft - (a.remaining / rate) * 24
        const valid = a.remaining != null && recent.length >= 5 && a.hoursLeft > 0
        return rank(
          a.name,
          valid ? clamp(100 - remain) : 0,
          !valid ? '—' : remain < 0 ? '早 ' + fmt(early) + 'h' : '餘 ' + fmt(remain) + '%',
          a.name + ' · ' + a.reset + ' 重置\n近七日均速 ' + fmt(rate) + ' 點／日\n預估重置時已用比例',
          remain < 0 ? 'var(--warn)' : colors[i],
        )
      }),
      '近 7 日均速',
      '線性估算',
      '',
    )
    for (const card of cards)
      if (card && ![0, 1, 3, 7, 8, 9].includes(cards.indexOf(card)))
        card.querySelector('.title b').textContent = ''
  }
  function settings() {
    const list = $('moduleList')
    list.innerHTML = [...chosen, ...cards.map((_, i) => i).filter((i) => !chosen.includes(i))]
      .map((i) => {
        const pos = chosen.indexOf(i)
        return (
          '<div class="item"><label><input type="checkbox" value="' +
          i +
          '" ' +
          (pos >= 0 ? 'checked' : '') +
          '> ' +
          titles[i] +
          '</label>' +
          (pos < 0
            ? ''
            : '<button data-move="-1" data-id="' +
              i +
              '" aria-label="上移 ' +
              titles[i] +
              '" ' +
              (pos === 0 ? 'disabled' : '') +
              '>↑</button><button data-move="1" data-id="' +
              i +
              '" aria-label="下移 ' +
              titles[i] +
              '" ' +
              (pos === chosen.length - 1 ? 'disabled' : '') +
              '>↓</button>') +
          '</div>'
        )
      })
      .join('')
  }
  $('moduleList').onchange = (e) => {
    const i = Number(e.target.value)
    chosen = e.target.checked ? [...chosen, i] : chosen.filter((v) => v !== i)
    settings()
    save()
    layout()
  }
  $('moduleList').onclick = (e) => {
    const b = e.target.closest('[data-move]')
    if (!b) return
    const i = chosen.indexOf(+b.dataset.id),
      j = i + Number(b.dataset.move)
    ;[chosen[i], chosen[j]] = [chosen[j], chosen[i]]
    settings()
    save()
    layout()
  }
  $('edit').onclick = () => {
    layout()
    settings()
    $('editor').showModal()
  }
  $('preset').onclick = () => {
    chosen = defaults.slice()
    settings()
    save()
    layout()
  }
  $('done').onclick = () => $('editor').close()
  $('reset').onclick = () => {
    sizes = {}
    cards.forEach((c) => {
      c.style.removeProperty('--w')
      c.style.removeProperty('--h')
    })
    save()
  }
  cards.forEach((card, i) => {
    if (sizes[i]) {
      card.style.setProperty('--w', sizes[i][0])
      card.style.setProperty('--h', sizes[i][1])
    }
    const grip = card.querySelector('.handle')
    function remember() {
      sizes[i] = [card.style.getPropertyValue('--w'), card.style.getPropertyValue('--h')]
      save()
    }
    grip.addEventListener('lostpointercapture', remember)
    grip.addEventListener('keyup', remember)
  })

  cards[6].querySelector('.chart').append($('usage'))
  $('edit').addEventListener('click', save)
  return {
    update(snapshot, history, usage) {
      prepare(snapshot, history, usage)
      allCharts()
      layout()
      $('board').hidden = false
    },
  }
})()
