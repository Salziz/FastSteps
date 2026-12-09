'use strict';
// Small text helpers shared by the parser, matcher and benchmark. Pure functions, no Forge imports.

const STOP = new Set(['of', 'the', 'a', 'an', 'and', 'for', 'per', 'each', 'pcs', 'pc', 'x', 'pack', 'packs', 'carton', 'cartons', 'box', 'boxes', 'bag', 'bags', 'litre', 'litres', 'liter', 'liters', 'l', 'kg', 'ream', 'reams', 'roll', 'rolls', 'bottle', 'bottles', 'unit', 'units', 'piece', 'pieces']);

function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function tokens(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !STOP.has(t))
    .map((t) => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t));
}

// Jaccard overlap of meaningful words, 0..1
function similarity(a, b) {
  const A = new Set(tokens(a));
  const B = new Set(tokens(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter += 1;
  return inter / (A.size + B.size - inter);
}

// "9,800" "9.8k" "₦12,500.50" "N 4500" -> number
function parseNaira(s) {
  if (s == null) return null;
  const m = String(s).toLowerCase().replace(/[₦n,\s]/g, '').match(/^(\d+(?:\.\d+)?)(k|m)?$/);
  if (!m) return null;
  let v = parseFloat(m[1]);
  if (m[2] === 'k') v *= 1000;
  if (m[2] === 'm') v *= 1000000;
  return v;
}

function formatNaira(v) {
  if (v == null || Number.isNaN(v)) return '-';
  return '₦' + Math.round(v).toLocaleString('en-NG');
}

module.exports = { slugify, tokens, similarity, parseNaira, formatNaira };
