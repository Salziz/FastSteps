'use strict';
// Market price benchmark from price observations. Pure and unit tested.
const { similarity } = require('./text');

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

// observations: [{ item, city, unitPrice, unit, source, at }]
// Picks observations for the same item (fuzzy name match), prefers the same city,
// keeps the last `days` days, and returns a range.
function benchmark(observations, { item, city, unit, days = 60, now = Date.now(), excludeSupplier = null } = {}) {
  const cutoff = now - days * 864e5;
  const sameItem = observations.filter((o) => (!excludeSupplier || o.supplierId !== excludeSupplier) && similarity(o.item, item) >= 0.5 && (!unit || !o.unit || o.unit === unit) && Date.parse(o.at) >= cutoff);
  const local = city ? sameItem.filter((o) => (o.city || '').toLowerCase() === city.toLowerCase()) : sameItem;
  const use = local.length >= 3 ? local : sameItem;
  if (!use.length) return null;
  const prices = use.map((o) => o.unitPrice).sort((a, b) => a - b);
  const sources = {};
  for (const o of use) sources[o.source] = (sources[o.source] || 0) + 1;
  return {
    item,
    city: use === local ? city : 'all cities',
    unit: unit || use[0].unit || null,
    n: prices.length,
    low: quantile(prices, 0.25),
    median: quantile(prices, 0.5),
    high: quantile(prices, 0.75),
    min: prices[0],
    max: prices.at(-1),
    sources,
    latestAt: use.map((o) => o.at).sort().at(-1),
  };
}

// 'high' if well above the usual range, 'good' if below it, 'fair' inside, null if no benchmark.
function judge(unitPrice, bm) {
  if (!bm || bm.n < 2 || unitPrice == null) return null;
  // Above the usual range AND clearly above the middle price, so tight ranges don't flag small differences.
  if (unitPrice > bm.high && unitPrice > bm.median * 1.12) return 'high';
  if (unitPrice < bm.low && unitPrice < bm.median * 0.92) return 'good';
  return 'fair';
}

module.exports = { benchmark, judge, quantile };
