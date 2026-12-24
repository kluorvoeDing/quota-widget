// 純計算，不碰畫面。輸入 quota.json / history.json / usage.json，輸出五個模組要用的數字。
;(function (root) {
  const HOUR = 3600e3, DAY = 86400e3, TZ = 8 * HOUR
  const LOW_5H = 50      // 5 小時額度剩這麼少才值得列出它的重置時間
  const FULL = 6.5       // 天；短於這個的週期視為提早重置
  const dayKey = (t) => new Date(t + TZ).toISOString().slice(0, 10)
  const sum = (a) => a.reduce((x, y) => x + (y ?? 0), 0)
  const label = (account) => (account === 'Google AI Pro' ? 'Gemini' : account)

  function series(history, key) {
    const i = (history?.keys || []).indexOf(key) + 1
    return i ? history.rows.filter((r) => Number.isFinite(r[i])).map((r) => [r[0], r[i]]) : []
  }
  // 一個帳戶可能有多組額度（Google：Gemini、Claude / GPT-OSS）
  function poolsOf(account, color) {
    const groups = new Map()
    for (const w of account.windows || []) {
      const m = /^(?:(.*?) · )?(5 小時|每週)$/.exec(w.label)
      if (!m) continue
      const name = m[1] || label(account.name)
      if (!groups.has(name)) groups.set(name, { name, account: account.name, color })
      groups.get(name)[m[2] === '每週' ? 'week' : 'short'] = w
    }
    return [...groups.values()]
  }

  const pools = (snapshot) =>
    snapshot.accounts.flatMap((account, color) =>
      poolsOf(account, color).map((p) => ({
        name: p.name, account: p.account, color,
        week: p.week?.remaining ?? null, short: p.short?.remaining ?? null,
        weekReset: p.week?.resetsAt || 0, shortReset: p.short?.resetsAt || 0,
      })),
    )

  // 接下來會發生的事：每週重置、快用完的 5 小時重置、重置卡到期；依時間排序
  function resets(snapshot, now) {
    const events = pools(snapshot).flatMap((p) => [
      p.week != null && p.week < 99.5 && { kind: 'week', at: p.weekReset, name: p.name, color: p.color, gain: 100 - p.week },
      p.short != null && p.short <= LOW_5H && { kind: 'short', at: p.shortReset, name: p.name, color: p.color, gain: 100 - p.short },
    ])
    snapshot.accounts.forEach((account, color) => {
      const week = poolsOf(account, color)[0]?.week?.remaining
      for (const at of account.resetCards || [])
        events.push({ kind: 'card', at, name: label(account.name), color, gain: week == null ? null : 100 - week })
    })
    return events.filter((e) => e && e.at > now).sort((a, b) => a.at - b.at)
  }

  function cycles(snapshot, history) {
    return snapshot.accounts.map((account, color) => {
      const name = label(account.name)
      const s = series(history, account.name + '|' + (account.name === 'Google AI Pro' ? 'Gemini · 每週' : '每週'))
      const segments = []
      let start = null, prev = null
      for (const [t, v] of s) {
        if (prev && v - prev[1] >= 5) {
          if (start != null) segments.push({ start, end: t, left: prev[1], used: 100 - prev[1], full: (t - start) / DAY >= FULL, current: false })
          start = t
        }
        prev = [t, v]
      }
      if (start != null && prev) segments.push({ start, end: prev[0], left: prev[1], used: 100 - prev[1], full: false, current: true })
      const full = segments.filter((x) => x.full)
      return {
        name, color, segments, fullCount: full.length,
        earlyCount: segments.filter((x) => !x.full && !x.current).length,
        avgUsed: full.length ? sum(full.map((x) => x.used)) / full.length : null,
      }
    })
  }

  // 最近 60 個完整日（不含今天）
  function trend(snapshot, history, usage, now) {
    const today = Date.parse(dayKey(now) + 'T00:00:00Z')
    const days = Array.from({ length: 60 }, (_, i) => new Date(today - (60 - i) * DAY).toISOString().slice(0, 10))
    const byDay = new Map((usage?.days || []).map((d) => [d.d, d.a]))
    return {
      days,
      accounts: snapshot.accounts.map((account, color) => {
        const s = series(history, account.name + '|' + (account.name === 'Google AI Pro' ? 'Gemini · 每週' : '每週'))
        const pts = new Map()
        s.slice(1).forEach(([t, v], i) => {
          const [t0, v0] = s[i]
          if (t - t0 <= DAY) pts.set(dayKey(t), (pts.get(dayKey(t)) || 0) + Math.max(0, v0 - v))
        })
        const known = days.some((d) => byDay.get(d)?.[account.name])
        // 有紀錄的帳戶，當天沒用就是 0；整段都沒有紀錄才是 null（例如這台 Mac 沒登入過）
        const read = (f) => days.map((d) => (known ? byDay.get(d)?.[account.name]?.[f] ?? 0 : null))
        return { name: label(account.name), color, usd: read('usd'), tok: read('tok'), pts: days.map((d) => pts.get(d) ?? null) }
      }),
    }
  }

  // @long 是同一模型的長 prompt 計價；-high 等是思考強度，都併回同一個模型
  const baseModel = (m) => m.split('@')[0].replace(/^gemini-4-helium/, 'gemini-helium').replace(/-(?:low|medium|high|xhigh|max)$/, '')

  function models(snapshot, usage, now, span = 30) {
    const today = dayKey(now), from = dayKey(now - span * DAY)
    const items = new Map(), accounts = snapshot.accounts.map((a, color) => ({ name: label(a.name), key: a.name, color, usd: null, tok: 0 }))
    let unpriced = 0
    for (const { d, a } of usage?.days || []) {
      if (d < from || d >= today) continue
      for (const acct of accounts) {
        const rec = a[acct.key]
        if (!rec) continue
        for (const [m, [usd, tok]] of Object.entries(rec.m || {})) {
          const id = acct.key + '|' + baseModel(m)
          if (!items.has(id)) items.set(id, { name: baseModel(m), account: acct.name, color: acct.color, usd: 0, tok: 0 })
          const it = items.get(id)
          it.usd += usd ?? 0; it.tok += tok
          acct.usd = (acct.usd ?? 0) + (usd ?? 0); acct.tok += tok
          if (usd == null) unpriced += tok
        }
      }
    }
    const total = sum(accounts.map((a) => a.usd)), tok = sum(accounts.map((a) => a.tok))
    return {
      from, to: dayKey(now - DAY), total, unpricedShare: tok ? unpriced / tok : 0, checked: usage?.checked ?? null, accounts,
      items: [...items.values()].map((x) => ({ ...x, share: total ? x.usd / total : 0 })).sort((a, b) => b.usd - a.usd || b.tok - a.tok),
    }
  }

  const quotaInsight = (snapshot, history, usage, now) => ({
    pools: pools(snapshot),
    resets: resets(snapshot, now),
    cycles: cycles(snapshot, history),
    trend: trend(snapshot, history, usage, now),
    models: models(snapshot, usage, now),
  })
  quotaInsight.resets = resets
  root.quotaInsight = quotaInsight
  if (typeof module !== 'undefined') module.exports = quotaInsight
})(typeof window !== 'undefined' ? window : globalThis)
