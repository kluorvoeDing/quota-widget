const moduleBoard = (() => {
  'use strict'
  let snapshot = null, now = Date.now()
  let pools = [], resets = [], cycles = [], trend = { days: [], accounts: [] }, models = null
  const hour = 3600000, day = 24 * hour
  const colors = ['#4182cf', '#23998b', '#9575ce', '#db9452']
  const color = a => colors[Number(a.color)] || 'var(--bar)'
  const $ = id => document.getElementById(id)
  const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
  const tip = s => `tabindex="0" data-tip="${esc(s)}" aria-label="${esc(s)}"`
  const iso = t => new Date(t + 8 * hour).toISOString()
  const md = s => Number(s.slice(5, 7)) + '/' + Number(s.slice(8, 10))
  const date = t => md(iso(t))
  const stamp = (t, relative = false) =>
    (relative && iso(t).slice(0, 10) === iso(now).slice(0, 10) ? '今天' : date(t)) + ' ' + iso(t).slice(11, 16)
  const fmt = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 1 })
  const money = n => { const d = n >= 10 ? 0 : 2; return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) }
  const pct = n => n > 0 && n < .001 ? '<0.1%' : fmt(n * 100) + '%'
  const scale = (n, max) => max > 0 ? Math.max(0, Math.min(100, n / max * 100)) : 0
  const sum = values => values.reduce((s, n) => s + (n ?? 0), 0)
  const dot = a => `<i class="dot" style="--c:${color(a)}"></i>`
  const track = (a, width, marker = null) => `<span class="module-track" style="--c:${color(a)}">
    <i style="width:${width}%"></i>${marker == null ? '' : `<em style="left:${marker}%"></em>`}</span>`
  const panel = (body, meta = '', info = '') => ({ body, meta, info })
  const axis = labels => `<div class="axis">${labels.map(s => '<span>' + esc(s) + '</span>').join('')}</div>`

  function remaining() {
    function cell(a, key, label, span) {
      const value = a[key], reset = a[key + 'Reset']
      if (value == null) return '<div class="balance">—</div>'
      const marker = reset > now ? scale(reset - now, span) : null
      const info = a.name + ' · ' + label + '剩餘 ' + fmt(value) + '%\n' +
        (!reset ? '尚無重置時間' : '時間剩餘 ' + fmt(marker ?? 0) + '% · ' + stamp(reset) + ' 重置')
      return `<div class="balance" ${tip(info)}><b>${Math.round(value)}%</b>${track(a, scale(value, 100), marker)}</div>`
    }
    const rows = pools.map(a => `<span>${esc(a.name)}</span>` + cell(a, 'short', '5 小時', 5 * hour) + cell(a, 'week', '每週', 7 * day))
    return panel(`<div class="balances"><span></span><small>5 小時</small><small>每週</small>${rows.join('')}</div>`, '', '色條＝剩餘額度 · 刻度＝剩餘時間')
  }

  function countdown(ms) {
    const minutes = Math.max(1, Math.round(ms / 60000)), hours = Math.floor(minutes / 60)
    if (minutes < 60) return minutes + ' 分後'
    if (hours < 24) return hours + ' 小時後'
    return Math.floor(hours / 24) + ' 天' + (hours % 24 ? ' ' + (hours % 24) + ' 小時後' : '後')
  }

  function timetable() {
    const what = { week: '每週重置', short: '5 小時重置', card: '重置卡到期' }
    const rows = resets.map(e => {
      const urgent = e.kind === 'card' && e.at - now <= 72 * hour
      const gain = e.gain == null ? '' : (e.kind === 'card' ? '現在用可補回 ' : '補回 ') + Math.round(e.gain) + ' 點'
      return `<li><time>${stamp(e.at, true)}</time><div><strong>${dot(e)}${esc(e.name)}</strong>
        <span class="${urgent ? 'warning' : ''}">${what[e.kind]}</span> <small>${gain}</small></div><small>${countdown(e.at - now)}</small></li>`
    })
    return panel(rows.length ? `<ol class="timetable">${rows.join('')}</ol>` : '<small>目前沒有要等的重置</small>',
      '', '每週額度、剩 50% 以下的 5 小時額度，以及重置卡到期時間')
  }

  function review() {
    const all = cycles.flatMap(a => a.segments)
    const start = Math.min(...all.map(s => s.start)), end = Math.max(...all.map(s => s.end))
    const span = end - start
    const ticks = all.length ? axis([0, .5, 1].map(f => date(start + span * f))) : ''
    const rows = cycles.map(a => {
      const segments = a.segments.map(s => {
        const duration = s.end - s.start
        const state = s.current ? '進行中' : s.full ? '完整' : '提早重置'
        const info = `${a.name} · ${state}\n${stamp(s.start)} – ${stamp(s.end)}\n${fmt(duration / day)} 天，用掉 ${fmt(s.used)}%，${s.current ? '目前' : '重置前'}剩 ${fmt(s.left)}%`
        return `<div class="period ${s.current ? 'current' : s.full ? '' : 'early'}" ${tip(info)}
          style="--c:${color(a)};left:${scale(s.start - start, span)}%;width:${scale(duration, span)}%">
          <i style="height:${scale(s.used, 100)}%"></i>${s.full ? '<span>' + Math.round(s.used) + '%</span>' : ''}</div>`
      })
      return `<div class="cycle"><div><div class="account">${esc(a.name)}</div><div class="timeline">${segments.join('') || '<small>無紀錄</small>'}</div></div>
        <div class="stats">${a.avgUsed == null ? '平均用量 —' : '平均用 ' + Math.round(a.avgUsed) + '%'}
        <small>完整 ${esc(a.fullCount)} 期・提早 ${esc(a.earlyCount)} 次</small></div></div>`
    })
    return panel(`<div class="cycle">${ticks}</div>${rows.join('')}<footer>格子寬度＝這一期撐了幾天・斜線＝提早重置・外框＝進行中</footer>`)
  }

  function legend(accounts, description) {
    return '<div class="legend">' + accounts.map(a =>
      `<span>${dot(a)}${esc(a.name)} ${esc(description(a))}</span>`).join('') + '</div>'
  }

  function costs() {
    const { total, accounts, items, unpricedShare, checked } = models
    if (!items.length) return panel('<small>尚無紀錄</small>')
    const stack = accounts.filter(a => a.usd != null).map(a =>
      `<i style="--c:${color(a)};width:${scale(a.usd, total)}%"></i>`).join('')
    const key = legend(accounts, a => a.usd == null ? '無紀錄' : pct(total ? a.usd / total : 0))
    const top = items.slice(0, 6), rest = items.slice(6)
    if (rest.length) top.push({ name: '其他 ' + rest.length + ' 個', usd: sum(rest.map(a => a.usd)), share: sum(rest.map(a => a.share)) })
    const rows = top.map(a => {
      const info = a.account ? a.account + ' · ' + a.name : a.name
      return `<div class="model" ${tip(info + '\n' + money(a.usd) + ' · ' + pct(a.share))}>
        <span class="label">${dot(a)}${esc(a.name)}</span>${track(a, scale(a.usd, items[0].usd))}
        <span class="amount">${money(a.usd)}</span><span class="share">${esc(pct(a.share))}</span></div>`
    })
    const note = unpricedShare > 0 ? `<strong class="warning">另有 ${esc(pct(unpricedShare))} token 未定價，金額偏低</strong>`
      : 'API 等值，非實際支出' + (checked ? '・價格表 ' + md(checked) : '')
    return panel(`<div class="stack">${stack}</div>${key}<div class="models">${rows.join('')}</div><footer>${note}</footer>`,
      `<b>近 30 天　${money(total)}</b>`)
  }

  let metric = 'usd', count = 30
  function trendPanel() {
    const group = (name, options, active) => `<div class="group" role="group" aria-label="${name}">${options.map(([value, label]) =>
      `<button type="button" value="${value}" aria-pressed="${active === value}">${label}</button>`).join('')}</div>`
    return panel(`<div class="controls" id="controls">
      ${group('用量單位', [['usd', '金額'], ['tok', 'Token'], ['pts', '額度']], metric)}
      ${group('期間', [[7, '7 天'], [30, '30 天']], count)}
      </div><div id="plot"></div>`, '<div class="summary" id="summary" aria-live="polite"></div>')
  }

  function drawTrend() {
    const days = trend.days.slice(-count)
    const accounts = trend.accounts.map(a => {
      const values = a[metric].slice(-count)
      // 整段期間金額或 Token 都是 0，代表這台 Mac 沒有紀錄，不是真的沒用
      return { ...a, values: metric !== 'pts' && !sum(values) ? values.map(() => null) : values }
    })
    const recorded = values => values.filter(v => v != null)
    const observed = values => recorded(values).length ? sum(values) : null
    const points = metric === 'pts'
    const format = v => v == null ? '無紀錄' : metric === 'usd' ? money(v) : fmt(v) + (points ? ' 點' : ' Token')
    const totals = points ? [] : days.map((_, i) => observed(accounts.map(a => a.values[i])))
    const ticks = axis([0, Math.floor(count / 2), count - 1].map(i => md(days[i])))
    const tips = days.map((d, i) => [md(d), ...accounts.map(a => a.name + '　' + format(a.values[i])),
      ...(points ? [] : ['合計　' + format(totals[i])])].join('\n'))
    function bars(series, max) {
      return '<div class="bars">' + days.map((_, i) => {
        const missing = series.every(a => a.values[i] == null)
        const parts = series.filter(a => a.values[i] != null).map(a =>
          `<i style="--c:${color(a)};height:${scale(a.values[i], max)}%"></i>`)
        return `<div class="day${missing ? ' missing' : ''}" ${tip(tips[i])}>${parts.join('')}</div>`
      }).join('') + '</div>'
    }
    if (points) {
      $('summary').textContent = ''
      $('plot').innerHTML = accounts.map(a => {
        const values = recorded(a.values)
        const avg = values.length ? '平均 ' + (sum(values) / values.length).toFixed(1) + ' 點／日' : '無紀錄'
        return `<div class="points"><div><div class="account">${dot(a)} ${esc(a.name)}</div>
          ${bars([a], Math.max(0, ...values))}</div><div class="stats">${avg}</div></div>`
      }).join('') + `<div class="points">${ticks}</div><small>各列依自身最高用量縮放・虛線＝無紀錄</small>`
      return
    }
    const total = observed(totals)
    const prior = observed(accounts.flatMap(a => a[metric].slice(-2 * count, -count)))
    let change = ''
    if (prior > 0 && total != null && trend.days.length >= 2 * count) {
      const delta = Math.round((total / prior - 1) * 100)
      change = `<small>比前 ${count} 天 ${delta > 0 ? '+' : ''}${delta}%</small>`
    }
    const totalText = metric === 'tok' && total != null
      ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 }).format(total) + ' Token'
      : format(total)
    $('summary').innerHTML = `<b ${tip('合計 ' + format(total))}>${totalText}</b>${change}`
    const top = Math.max(0, ...totals)
    const peak = metric === 'tok' ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(top) : money(top)
    $('plot').innerHTML = `<div><small>單日最高 ${peak}</small>` + bars(accounts, top) + ticks + '</div>' +
      legend(accounts, a => { const v = observed(a.values); return metric === 'tok' && v != null ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(v) : format(v) })
  }

  // ---------- 卡片：選擇、排序、尺寸 ----------
  const defs = [
    ['left', '剩餘額度', remaining], ['resets', '重置時刻表', timetable], ['cycles', '週期回顧', review],
    ['trend', '用量走勢', trendPanel], ['models', '模型與成本', costs]
  ]
  const ids = defs.map(d => d[0]), titles = Object.fromEntries(defs)
  const prefsKey = 'quota-widget-layout-v2'
  let prefs = {}
  try { prefs = JSON.parse(localStorage.getItem(prefsKey)) || {} } catch {}
  let chosen = Array.isArray(prefs.chosen) ? prefs.chosen.filter(id => ids.includes(id)) : [...ids]
  let sizes = prefs.sizes || {}
  if (['usd', 'tok', 'pts'].includes(prefs.metric)) metric = prefs.metric
  if ([7, 30].includes(prefs.count)) count = prefs.count
  function save() {
    try { localStorage.setItem(prefsKey, JSON.stringify({ chosen, sizes, metric, count })) }
    catch { $('saveState').textContent = '僅本次有效' }
  }

  const cards = {}
  for (const [id, title] of defs) {
    const card = document.createElement('section')
    card.className = 'card'
    card.dataset.module = id
    card.innerHTML = `<div class="title"><h2>${title}</h2><div class="meta"></div></div><div class="body"></div>
      <button type="button" class="handle" aria-label="調整${title}尺寸" title="拖曳調整尺寸"></button>`
    const grip = card.querySelector('.handle')
    const apply = ([w, h]) => { card.style.setProperty('--w', w); card.style.setProperty('--h', h) }
    const resize = (w, h) => {
      sizes[id] = [Math.min($('board').clientWidth, Math.max(248, w)) + 'px', Math.max(120, Math.min(620, h)) + 'px']
      apply(sizes[id])
    }
    if (sizes[id]) apply(sizes[id])
    grip.onpointerdown = e => {
      e.preventDefault()
      grip.setPointerCapture(e.pointerId)
      const { width, height } = card.getBoundingClientRect()
      grip.onpointermove = m => resize(width + m.clientX - e.clientX, height + m.clientY - e.clientY)
      grip.onlostpointercapture = () => { grip.onpointermove = null; save() }
    }
    grip.onkeydown = e => {
      if (!e.key.startsWith('Arrow')) return
      e.preventDefault()
      resize(card.offsetWidth + ({ ArrowRight: 16, ArrowLeft: -16 }[e.key] || 0), card.offsetHeight + ({ ArrowUp: -16, ArrowDown: 16 }[e.key] || 0))
      save()
    }
    $('board').append(card)
    cards[id] = card
  }

  function layout() {
    $('empty').hidden = chosen.length > 0
    for (const id of ids) {
      cards[id].style.order = chosen.indexOf(id)
      cards[id].hidden = !chosen.includes(id)
    }
  }
  function draw(id) {
    const { body, meta, info } = defs.find(d => d[0] === id)[2]()
    const card = cards[id], heading = card.querySelector('h2')
    card.querySelector('.body').innerHTML = body
    card.querySelector('.meta').innerHTML = meta
    heading.toggleAttribute('data-tip', !!info)
    if (info) { heading.dataset.tip = info; heading.tabIndex = 0 }
    if (id === 'trend') drawTrend()
  }

  function settings() {
    $('moduleList').innerHTML = [...chosen, ...ids.filter(id => !chosen.includes(id))].map(id => {
      const at = chosen.indexOf(id)
      const move = (step, text, off) => `<button type="button" data-move="${step}" data-id="${id}" aria-label="${text}${titles[id]}" ${off ? 'disabled' : ''}>${step < 0 ? '↑' : '↓'}</button>`
      return `<div class="item"><label><input type="checkbox" value="${id}" ${at >= 0 ? 'checked' : ''}> ${titles[id]}</label>` +
        (at < 0 ? '' : move(-1, '上移', at === 0) + move(1, '下移', at === chosen.length - 1)) + '</div>'
    }).join('')
  }
  const changed = () => { settings(); save(); layout() }
  $('moduleList').onchange = e => {
    const id = e.target.value
    chosen = e.target.checked ? [...chosen, id] : chosen.filter(v => v !== id)
    changed()
  }
  $('moduleList').onclick = e => {
    const button = e.target.closest('[data-move]')
    if (!button) return
    const i = chosen.indexOf(button.dataset.id), j = i + Number(button.dataset.move)
    ;[chosen[i], chosen[j]] = [chosen[j], chosen[i]]
    changed()
  }
  $('edit').onclick = () => { settings(); $('editor').showModal() }
  $('done').onclick = () => $('editor').close()
  $('preset').onclick = () => { chosen = [...ids]; changed() }
  $('reset').onclick = () => {
    sizes = {}
    for (const id of ids) { cards[id].style.removeProperty('--w'); cards[id].style.removeProperty('--h') }
    save()
  }

  cards.trend.addEventListener('click', e => {
    const button = e.target.closest('#controls button')
    if (!button) return
    if (Number(button.value)) count = Number(button.value)
    else metric = button.value
    for (const item of button.parentElement.children) item.setAttribute('aria-pressed', String(item === button))
    drawTrend()
    save()
  })
  // 倒數每分鐘更新；過了的項目會自己消失
  setInterval(() => {
    if (!snapshot || document.hidden) return
    now = Date.now()
    resets = quotaInsight.resets(snapshot, now)
    draw('resets')
  }, 60000)

  const popup = $('tip')
  function show(node) {
    popup.hidden = !node
    if (!node) return
    popup.style.left = '6px'
    popup.textContent = node.dataset.tip
    const rect = node.getBoundingClientRect()
    const x = rect.left + (rect.width - popup.offsetWidth) / 2
    const y = rect.top - popup.offsetHeight - 6
    popup.style.left = Math.max(6, Math.min(x, innerWidth - popup.offsetWidth - 6)) + 'px'
    popup.style.top = Math.max(6, y >= 6 ? y : Math.min(rect.bottom + 6, innerHeight - popup.offsetHeight - 6)) + 'px'
  }
  const target = e => e.target.closest('[data-tip]')
  document.addEventListener('pointerover', e => show(target(e)))
  document.addEventListener('pointerout', () => show(document.activeElement.closest('[data-tip]')))
  document.addEventListener('focusin', e => show(target(e)))
  document.addEventListener('focusout', () => show(null))
  document.addEventListener('keydown', e => { if (e.key === 'Escape') show(null) })
  window.addEventListener('scroll', () => show(document.activeElement.closest('[data-tip]')))
  window.addEventListener('resize', () => show(null))

  return {
    update(data, history, usage) {
      snapshot = data
      now = Date.now()
      ;({ pools, resets, cycles, trend, models } = quotaInsight(data, history, usage, now))
      ids.forEach(draw)
      layout()
      $('board').hidden = false
    }
  }
})()
