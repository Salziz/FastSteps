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

module.exports = { pickRequest, matchLines, quoteTotal, rankQuotes };
