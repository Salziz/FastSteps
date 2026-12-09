'use strict';
// Rule-based extraction. Used when no AI key is set, and as a cross-check on AI output
// (a price the AI returns must appear in the message text). Pure and unit tested.
const { parseNaira } = require('./text');

const UNITS = 'cartons?|packs?|boxes|box|bags?|reams?|rolls?|bottles?|litres?|liters?|ltrs?|kg|pieces?|pcs|units?|dozens?|crates?|gallons?|jerrycans?|tins?|sachets?';
const MONEY = '(?:₦|ngn|n)?\\s?\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|(?:₦|ngn|n)\\s?\\d+(?:\\.\\d+)?k?|\\d+(?:\\.\\d+)?k|\\d{3,}(?:\\.\\d+)?';

function cleanName(s) {
  return String(s || '')
    .replace(/^[\s\-•*:,.;0-9)]+/, '')
    .replace(/\b(price|cost|is|at|for|of|the|we|have|go|goes|sell|selling|our)\b/gi, ' ')
    .replace(/[:=\-–@]+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function singularUnit(u) {
  if (!u) return null;
  u = u.toLowerCase();
  if (u === 'boxes') return 'box';
  if (/^(litres?|liters?|ltrs?)$/.test(u)) return 'litre';
  if (u === 'pcs') return 'piece';
  return u.replace(/s$/, '');
}

// "A4 paper: ₦9,800 per carton", "tissue 4,500/pack", "Gloves (box of 100) @ 6500 each"
function extractPrices(text) {
  const out = [];
  const lines = String(text || '').split(/\n|;|(?<=\D)\.\s|,\s+(?=[a-z])/i);
  const re = new RegExp(`(${MONEY})\\s*(?:naira)?\\s*(?:/|per|a|each|@)?\\s*(${UNITS})?`, 'i');
  for (const line of lines) {
    const m = line.match(re);
    if (!m) continue;
    const price = parseNaira(m[1]);
    if (!price || price < 50) continue; // skip quantities like "40"
    const before = line.slice(0, m.index);
    const after = line.slice(m.index + m[0].length);
    let name = cleanName(before);
    if (!name) name = cleanName(after.replace(/\b(for|of)\b/i, ''));
    if (!name) continue;
    out.push({ name, unitPrice: price, unit: singularUnit(m[2]) });
  }
  return out;
}

// "40 cartons of A4 paper, 20 packs tissue" -> [{quantity, unit, name}]
function extractQuantities(text) {
  const out = [];
  const re = new RegExp(`(\\d+)\\s*(${UNITS})?\\s*(?:of\\s+)?([a-z][a-z0-9 \\-()]{1,40}?)(?=,|\\.|;|\\n| and |$| by | before )`, 'gi');
  let m;
  const t = String(text || '');
  while ((m = re.exec(t))) {
    const name = cleanName(m[3]);
    if (!name || /^(days?|hours?|am|pm|naira)$/i.test(name)) continue;
    out.push({ quantity: Number(m[1]), unit: singularUnit(m[2]), name });
  }
  return out;
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// Finds a delivery or need-by date. Returns YYYY-MM-DD or null.
function extractDate(text, base = new Date()) {
  const t = String(text || '').toLowerCase();
  const iso = (d) => d.toISOString().slice(0, 10);
  const b = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()));
  if (/\btoday\b/.test(t)) return iso(b);
  if (/\btomorrow\b|\btmrw\b|\btmr\b/.test(t)) return iso(new Date(b.getTime() + 864e5));
  const dm = t.match(/\b(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?\b/);
  if (dm) {
    const year = dm[3] ? (dm[3].length === 2 ? 2000 + Number(dm[3]) : Number(dm[3])) : b.getUTCFullYear();
    const d = new Date(Date.UTC(year, Number(dm[2]) - 1, Number(dm[1])));
    if (!Number.isNaN(d.getTime())) return iso(d);
  }
  const inDays = t.match(/\bin\s+(\d+)\s+days?\b/);
  if (inDays) return iso(new Date(b.getTime() + Number(inDays[1]) * 864e5));
  for (let i = 0; i < 7; i += 1) {
    if (new RegExp(`\\b${DAYS[i]}\\b`).test(t)) {
      let diff = (i - b.getUTCDay() + 7) % 7;
      if (diff === 0) diff = 7;
      return iso(new Date(b.getTime() + diff * 864e5));
    }
  }
  return null;
}

function extractRef(text) {
  const m = String(text || '').match(/\b([A-Z][A-Z0-9]{1,9}-\d+)\b/);
  return m ? m[1] : null;
}

module.exports = { extractPrices, extractQuantities, extractDate, extractRef };
