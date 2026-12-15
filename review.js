// 复盘与候选校验示例，测试见 review.test.cjs
/* Independent, offline examples of the public interface contracts. */
(function (root) {
  const labels = {
    chest: '胸部', back: '背部', shoulder: '肩部', arm: '手臂',
    abdomen: '腹部', waist: '腰部', hip: '臀部', thigh: '大腿', calf: '小腿'
  }

  // Count a region at most once per record. Preserve missing scores.
  function summarize(records, days, now = Date.now()) {
    if (![1, 7, 30].includes(days)) throw new RangeError('Unknown window')
    const start = days === 1 ? new Date(now).setHours(0, 0, 0, 0) : now - days * 86400000
    const counts = Object.fromEntries(Object.keys(labels).map(key => [key, 0]))
    const trend = []
    for (const row of records) {
      if (!Number.isFinite(row.time) || row.time < start || row.time > now) continue
      const regions = [...new Set(row.regions)].filter(key => Object.hasOwn(labels, key))
      for (const key of regions) counts[key]++
      if (regions.length === 1 && [row.before, row.after].every(x => Number.isInteger(x) && x >= 0 && x <= 10)) {
        trend.push({region: regions[0], time: row.time, before: row.before, after: row.after})
      }
    }
    const heat = Object.fromEntries(Object.entries(counts).map(([key, n]) => [key, n < 3 ? n : n < 5 ? 3 : 4]))
    return {counts, heat, trend: trend.sort((a, b) => a.time - b.time)}
  }

  // Public contract example. No raw model text or unchecked library IDs reach the UI.
  function selectCards(result, catalog, regions, scene, extra = 0) {
    if (result?.state !== 'preview' || result.red_flag !== false || result.blocked !== false) return []
    if (!['home', 'gym'].includes(scene) || !Array.isArray(result[scene])) return []
    if (!Array.isArray(regions) || !regions.length || regions.length > 2 || !regions.every(k => Object.hasOwn(labels,k))) return []
    const valid = new Map()
    for (const id of result[scene]) {
      const item = catalog.find(x => x.id === id && x.scene === scene && regions.includes(x.region))
      if (item) valid.set(id, item)
    }
    const cards = [...valid.values()]
    if (cards.length < 2 || !regions.every(k => cards.slice(0,2).some(c => c.region === k))) return []
    return cards.slice(0, extra === 1 ? 3 : 2)
  }
  const api = {labels, summarize, selectCards}
  if (typeof module !== 'undefined') module.exports = api
  else root.BodyReview = api
})(globalThis)
