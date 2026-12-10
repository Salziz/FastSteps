'use strict';
// Matching supplier replies to open purchase requests. Pure and unit tested.
const { similarity } = require('./text');

// openRequests: [{ issueKey, sentAt }] the supplier was asked about, newest first preferred.
function pickRequest({ ref, openRequests }) {
  if (ref && openRequests.some((r) => r.issueKey === ref)) return ref;
  if (ref) return ref; // an explicit reference wins even if we never sent it an RFQ
  const sorted = [...openRequests].sort((a, b) => String(b.sentAt).localeCompare(String(a.sentAt)));
  return sorted.length ? sorted[0].issueKey : null;
}

// Map each quoted line to the closest requested line item (by name).
function matchLines(requestItems, quotedLines) {
  return quotedLines.map((q) => {
    let best = null;
    let score = 0;
    for (const it of requestItems) {
      const s = similarity(it.name, q.name);
      if (s > score) { score = s; best = it; }
    }
    return { ...q, requestItem: score >= 0.34 ? best.name : null, matchScore: Math.round(score * 100) / 100 };
  });
}

// Total cost of a quote against the requested quantities.
function quoteTotal(requestItems, lines) {
  let total = 0;
  let covered = 0;
  for (const it of requestItems) {
    const line = lines.find((l) => l.requestItem === it.name);
    if (line && line.unitPrice) { total += line.unitPrice * (it.quantity || 1); covered += 1; }
  }
  return { total, covered, of: requestItems.length };
}

// Ranks quotes: full coverage first, then cheapest, then earliest delivery.
function rankQuotes(quotes) {
  return [...quotes].sort((a, b) => (b.covered - a.covered) || (a.total - b.total) || String(a.deliveryDate || '9').localeCompare(String(b.deliveryDate || '9')));
}

// Cheapest supplier per item. Returns null unless splitting beats the best single full quote.
function splitOrder(requestItems, quotes) {
  const lines = [];
  for (const it of requestItems) {
    let best = null;
    for (const q of quotes) {
      const l = q.lines.find((x) => x.requestItem === it.name && x.unitPrice);
      if (l && (!best || l.unitPrice < best.unitPrice)) best = { item: it.name, supplierId: q.supplierId, supplierName: q.supplierName, unitPrice: l.unitPrice, quantity: it.quantity || 1 };
    }
    if (!best) return null; // some item has no price at all
    lines.push({ ...best, cost: best.unitPrice * best.quantity });
  }
  const total = lines.reduce((a, l) => a + l.cost, 0);
  const full = quotes.filter((q) => q.covered === requestItems.length).sort((a, b) => a.total - b.total)[0];
  const suppliers = [...new Set(lines.map((l) => l.supplierName))];
  if (suppliers.length < 2 || !full || full.total - total <= 0) return null;
  return { lines, total, suppliers, saving: full.total - total, versus: full.supplierName };
}

module.exports = { pickRequest, matchLines, quoteTotal, rankQuotes, splitOrder };
