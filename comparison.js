const quotaComparison = (() => {
  const dayLength = 86400000
  const taipeiDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' })
  const dateKey = day => new Date(day).toISOString().slice(0, 10)
  const dayStart = timestamp => Date.parse(taipeiDate.format(timestamp) + 'T00:00:00Z')
  const dayLabel = key => Number(key.slice(5, 7)) + '/' + Number(key.slice(8, 10))
  const shortPeriod = days => dayLabel(days[0]) + '–' + dayLabel(days[days.length - 1])
  const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const total = values => values.reduce((sum, value) => sum + (value ?? 0), 0)
  const usable = value => typeof value === 'number' && Number.isFinite(value) && value >= 0
  const styles = { band: '差距帶', heat: '雙列熱圖', accounts: '帳戶差值' }
  const periods = { week: ['本週', '前週'], month: ['本月', '上月'] }

  function datePairs(view, timestamp) {
    const today = dayStart(timestamp)
    const date = new Date(today)
    const month = date.getUTCMonth()
    const year = date.getUTCFullYear()
    const weekly = view === 'week'
    const first = weekly ? today - (date.getUTCDay() + 6) % 7 * dayLength : Date.UTC(year, month, 1)
    const previous = weekly ? first - 7 * dayLength : Date.UTC(year, month - 1, 1)
    const count = Math.min((today - first) / dayLength, (first - previous) / dayLength)
    return Array.from({ length: count }, (_, i) => [dateKey(first + i * dayLength), dateKey(previous + i * dayLength)])
  }

  function quotaDays(history, names) {
    const days = new Map()
    if (!Array.isArray(history?.keys) || !Array.isArray(history?.rows)) return days
    const rows = history.rows.filter(row => Array.isArray(row) && usable(row[0])).slice().sort((a, b) => a[0] - b[0])
    const accountIndices = new Map(names.map((name, i) => [name, i]))
    history.keys.forEach((key, column) => {
      if (typeof key !== 'string') return
      const divider = key.indexOf('|')
      if (divider < 0 || !/(?:每週|weekly)$/i.test(key.slice(divider + 1))) return
      const account = accountIndices.get(key.slice(0, divider))
      if (account === undefined) return

      let prior = null
      for (const row of rows) {
        const remaining = row[column + 1]
        if (!usable(remaining) || remaining > 100) continue
        const day = dayStart(row[0])
        if (prior && day - prior.day <= dayLength) {
          const key = dateKey(day)
          if (!days.has(key)) days.set(key, { values: names.map(() => null) })
          const values = days.get(key).values
          values[account] = (values[account] ?? 0) + Math.max(0, prior.remaining - remaining)
        }
        prior = { day, remaining }
      }
    })
    return days
  }

  function costDays(usage, names) {
    const days = new Map()
    if (!Array.isArray(usage?.days)) return days
    for (const day of usage.days) {
      if (typeof day?.d !== 'string') continue
      const values = names.map(name => usable(day.a?.[name]?.usd) ? day.a[name].usd : null)
      if (!values.some(value => value !== null)) continue
      const unpriced = names.some(name => Object.values(day.a?.[name]?.m || {}).some(model => model?.[0] === null))
      days.set(day.d, { values, unpriced })
    }
    return days
  }

  function buildData(pairs, days, names) {
    const entries = pairs.map(([date, priorDate]) => {
      const current = days.get(date)
      const previous = days.get(priorDate)
      const complete = Boolean(current && previous)
      return { date, priorDate, current, previous, complete }
    })
    const matched = entries.filter(entry => entry.complete)
    const breakdown = names.map((name, i) => {
      const sums = ['current', 'previous'].map(side => {
        const recorded = matched.map(entry => entry[side].values[i]).filter(value => value !== null)
        return recorded.length ? total(recorded) : null
      })
      return { name, current: sums[0], previous: sums[1], difference: sums.every(value => value !== null) ? sums[0] - sums[1] : null }
    })
    return {
      entries, matched: matched.length, breakdown,
      current: total(matched.map(entry => total(entry.current.values))),
      previous: total(matched.map(entry => total(entry.previous.values))),
      unpriced: matched.some(entry => entry.current.unpriced || entry.previous.unpriced),
    }
  }

  const width = 320
  const left = 31
  const right = 313
  const xFor = (index, size) => left + (right - left) * index / size

  function drawBand(data, formatTick) {
    const max = Math.max(data.current, data.previous)
    const order = max ? 10 ** Math.floor(Math.log10(max)) : 1
    const ceiling = Math.max(order, Math.ceil(max / order) * order)
    const bottom = 116
    const y = n => bottom - n / ceiling * 102
    const grid = [0, ceiling / 2, ceiling].map(value =>
      '<line x1="' + left + '" x2="' + right + '" y1="' + y(value) + '" y2="' + y(value) + '"/>' +
      '<text x="' + (left - 5) + '" y="' + (y(value) + 3) + '" text-anchor="end">' + formatTick(value) + '</text>'
    ).join('')
    const size = data.entries.length
    let a = 0, b = 0
    let current = '', previous = '', ribbons = ''
    const polygon = (x1, a1, b1, x2, a2, b2, isLower) =>
      `<polygon class="${isLower ? 'compare-warm' : 'compare-cool'}" points="${x1},${y(a1)} ${x2},${y(a2)} ${x2},${y(b2)} ${x1},${y(b1)}"/>`

    data.entries.forEach((entry, i) => {
      if (!entry.complete) return
      const x1 = xFor(i, size), x2 = xFor(i + 1, size)
      const nextA = a + total(entry.current.values), nextB = b + total(entry.previous.values)
      const start = a - b, end = nextA - nextB
      current += `M ${x1} ${y(a)} L ${x2} ${y(nextA)} `
      previous += `M ${x1} ${y(b)} L ${x2} ${y(nextB)} `
      if (start * end < 0) {
        const fraction = start / (start - end)
        const x = x1 + (x2 - x1) * fraction
        const cross = a + (nextA - a) * fraction
        ribbons += polygon(x1, a, b, x, cross, cross, start < 0) + polygon(x, cross, cross, x2, nextA, nextB, end < 0)
      } else {
        ribbons += polygon(x1, a, b, x2, nextA, nextB, (start || end) < 0)
      }
      a = nextA
      b = nextB
    })
    return `<svg viewBox="0 0 ${width} 132" preserveAspectRatio="none" aria-hidden="true"><g class="compare-grid">${grid}</g>${ribbons}<path class="compare-prior" d="${previous}"/><path class="compare-current" d="${current}"/><line class="compare-cursor" y1="11" y2="${bottom}" hidden/></svg>`
  }

  const heatLeft = 49

  function drawHeat(data, labels) {
    const maximum = Math.max(1e-6, ...data.entries.flatMap(entry => [entry.current, entry.previous].filter(Boolean).map(day => total(day.values))))
    const stride = (right - heatLeft) / data.entries.length
    const cells = (side, y) => data.entries.map((entry, i) => {
      const day = entry[side]
      const opacity = day ? 0.12 + 0.88 * total(day.values) / maximum : 1
      return `<rect class="compare-cell${day ? '' : ' compare-missing'}" data-index="${i}" x="${heatLeft + i * stride}" y="${y}" width="${stride - 2}" height="24" rx="2" fill-opacity="${opacity}"/>`
    }).join('')
    return `<svg class="compare-heat" viewBox="0 0 ${width} 132" preserveAspectRatio="none" aria-hidden="true"><text x="4" y="49">${labels[0]}</text><text x="4" y="84">${labels[1]}</text>${cells('current', 32)}${cells('previous', 67)}</svg>`
  }

  function drawAccounts(data, signed) {
    const max = Math.max(1e-6, ...data.breakdown.map(account => Math.abs(account.difference ?? 0)))
    return '<div class="compare-accounts">' + data.breakdown.map((account, i) => {
      const value = account.difference
      const bar = value === null ? '' : `<i class="${value < 0 ? 'compare-negative' : 'compare-positive'}" style="width:${Math.abs(value) / max * 48}%"></i>`
      return `<div class="compare-account" data-index="${i}"><span>${escape(account.name)}</span><span class="compare-track">${bar}</span><b>${value === null ? '—' : signed(value)}</b></div>`
    }).join('') + '</div>'
  }

  function mount({ plot, summary, axis, legend }) {
    let active = null, index = -1, pinned = false
    const qty = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 1 })
    const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
    const usdAxis = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 1, notation: 'compact' })
    const measure = value => value === null ? '—' : active.mode === 'cost' ? usd.format(value) : qty.format(value) + ' 點'
    function signed(value) {
      const threshold = active.mode === 'cost' ? 0.005 : 0.05
      const sign = Math.abs(value) < threshold ? '' : value < 0 ? '−' : '+'
      return sign + measure(Math.abs(value))
    }
    function clear() {
      if (!active) return
      plot.querySelector('.compare-tip')?.setAttribute('hidden', '')
      plot.querySelector('.compare-cursor')?.setAttribute('hidden', '')
      plot.querySelectorAll('.compare-hit').forEach(el => el.classList.remove('compare-hit'))
      pinned = false
      index = -1
    }
    function stop() {
      clear()
      active = null
      plot.removeAttribute('tabindex')
      plot.removeAttribute('aria-label')
      plot.removeAttribute('role')
      plot.removeAttribute('data-comparison')
    }
    function detail(i) {
      if (!active?.data.entries.length) return
      const { data, style, labels } = active
      const accountView = style === 'accounts'
      const length = accountView ? data.breakdown.length : data.entries.length
      index = Math.max(0, Math.min(length - 1, i))
      const tip = plot.querySelector('.compare-tip')
      let html, position
      if (accountView) {
        const item = data.breakdown[index]
        html = `<div class="day">${escape(item.name)}</div><div><span>${labels[0]}</span><span>${measure(item.current)}</span></div><div><span>${labels[1]}</span><span>${measure(item.previous)}</span></div><div><b>差值</b><span>${item.difference === null ? '—' : signed(item.difference)}</span></div>`
        position = width * 0.64
      } else {
        const entry = data.entries[index]
        const display = (day, j) => measure(day?.values[j] ?? null)
        const amount = day => measure(day ? total(day.values) : null)
        html = `<div class="day"><span>當日用量</span><span>${dayLabel(entry.date)} ／ ${dayLabel(entry.priorDate)}</span></div><div><b>合計</b><span>${amount(entry.current)} ／ ${amount(entry.previous)}</span></div>` +
          data.breakdown.map(({ name }, j) => `<div><span>${escape(name)}</span><span>${display(entry.current, j)} ／ ${display(entry.previous, j)}</span></div>`).join('')
        position = style === 'band' ? xFor(index + 1, length) : heatLeft + (right - heatLeft) * (index + 0.5) / length
        const cursor = plot.querySelector('.compare-cursor')
        if (cursor) {
          cursor.setAttribute('x1', position)
          cursor.setAttribute('x2', position)
          cursor.removeAttribute('hidden')
        }
      }
      plot.querySelectorAll('[data-index]').forEach(el => el.classList.toggle('compare-hit', Number(el.dataset.index) === index))
      tip.innerHTML = html
      tip.removeAttribute('hidden')
      const anchor = position / width * plot.clientWidth
      const target = anchor > plot.clientWidth / 2 ? anchor - tip.offsetWidth - 8 : anchor + 8
      tip.style.left = Math.max(0, Math.min(plot.clientWidth - tip.offsetWidth, target)) + 'px'
    }
    function hit(event) {
      const target = event.target.closest('[data-index]')
      if (target) return Number(target.dataset.index)
      if (active.style === 'accounts') return -1
      const rect = plot.getBoundingClientRect()
      const x = (event.clientX - rect.left) / rect.width * width
      const n = active.data.entries.length
      if (active.style === 'heat') return Math.floor((x - heatLeft) / (right - heatLeft) * n)
      return Math.max(0, Math.round((x - left) / (right - left) * n) - 1)
    }
    plot.addEventListener('pointermove', event => {
      if (active && !pinned) {
        const i = hit(event)
        if (i >= 0) detail(i)
      }
    })
    plot.addEventListener('pointerdown', event => {
      if (!active) return
      const i = hit(event)
      if (i < 0) return
      if (pinned && i === index) return clear()
      detail(i)
      pinned = true
    })
    plot.addEventListener('pointerleave', () => { if (!pinned) clear() })
    plot.addEventListener('blur', clear)
    plot.addEventListener('keydown', event => {
      if (!active) return
      if (event.key === 'Escape') return clear()
      const direction = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1, Enter: 0, ' ': 0 }[event.key]
      if (direction === undefined) return
      event.preventDefault()
      detail(index < 0 ? 0 : index + direction)
    })

    function render({ view, style, mode, names, history, usage, timestamp }) {
      const labels = periods[view]
      const pairs = datePairs(view, timestamp)
      const days = mode === 'cost' ? costDays(usage, names) : quotaDays(history, names)
      const data = buildData(pairs, days, names)
      clear()
      active = { data, style, labels, mode }
      plot.dataset.comparison = style
      plot.tabIndex = 0
      plot.setAttribute('role', 'group')
      plot.setAttribute('aria-label', styles[style] + '，使用方向鍵查看明細')
      axis.innerHTML = ''
      axis.removeAttribute('data-comparison')
      legend.innerHTML = ''
      if (!data.matched) {
        summary.innerHTML = ''
        plot.innerHTML = `<div class="nodata">${pairs.length ? '缺少可比較的同期資料' : '本期還沒有完整日'}</div><div class="tip compare-tip" hidden></div>`
        return
      }
      const pct = data.previous > 0 ? Math.round((data.current - data.previous) / data.previous * 1000) / 10 : null
      const change = pct === null ? '—' : (pct > 0 ? '+' : '') + pct.toFixed(1) + '%'
      const unit = mode === 'cost' ? 'API 等值估算（USD）' : '配額快照觀察到的下降百分點'
      summary.innerHTML = `<div title="${unit}"><strong>${labels[0]} ${measure(data.current)}</strong><small>${labels[1]} ${measure(data.previous)}</small></div><b>${change}</b>`
      const graphic = style === 'accounts' ? drawAccounts(data, signed) : style === 'heat' ? drawHeat(data, labels) :
        drawBand(data, value => mode === 'cost' ? usdAxis.format(value) : qty.format(value))
      plot.innerHTML = graphic + '<div class="tip compare-tip" role="status" hidden></div>'
      const tickIndices = [...new Set([0, Math.floor((pairs.length - 1) / 2), pairs.length - 1])]
      axis.dataset.comparison = style
      axis.innerHTML = style === 'accounts' ? '<span>低於前期</span><span>高於前期</span>' :
        tickIndices.map(i => {
          const x = style === 'band' ? xFor(i + 1, pairs.length) : heatLeft + (right - heatLeft) * (i + 0.5) / pairs.length
          return `<span class="compare-tick" style="left:${x / width * 100}%">${dayLabel(pairs[i][0])}</span>`
        }).join('')
      const notes = [unit]
      if (data.matched !== pairs.length) notes.push(`僅納入 ${data.matched}/${pairs.length} 組有資料的日期`)
      if (data.unpriced) notes.push('未計入未定價模型')
      legend.innerHTML = labels.map((label, i) => {
        const marker = style === 'band' ? `<i class="compare-key${i ? ' prior-key' : ''}"></i>` : ''
        return `<span>${marker}${label} ${shortPeriod(pairs.map(pair => pair[i]))}</span>`
      }).join('') + `<span class="compare-note">${notes.join(' · ')}</span>`
    }
    return { render, stop }
  }

  return { mount }
})()
