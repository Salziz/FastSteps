'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractPrices, extractQuantities, extractDate, extractRef } = require('../src/lib/rules');
const { benchmark, judge } = require('../src/lib/benchmark');
const { pickRequest, matchLines, quoteTotal, rankQuotes } = require('../src/lib/match');
const { normalize } = require('../src/lib/normalize');
const { parseNaira, similarity } = require('../src/lib/text');

test('parseNaira handles commas, k and the naira sign', () => {
  assert.equal(parseNaira('₦9,800'), 9800);
  assert.equal(parseNaira('9.8k'), 9800);
  assert.equal(parseNaira('N 4500'), 4500);
});

test('extractPrices reads casual supplier quotes', () => {
  const lines = extractPrices('A4 paper: ₦9,800 per carton\nTissue 4,500/pack\nnitrile gloves @ 6.5k box');
  assert.deepEqual(lines.map((l) => [l.name.toLowerCase(), l.unitPrice, l.unit]), [
    ['a4 paper', 9800, 'carton'],
    ['tissue', 4500, 'pack'],
    ['nitrile gloves', 6500, 'box'],
  ]);
});

test('extractQuantities reads a client request', () => {
  const q = extractQuantities('We need 40 cartons of A4 paper, 20 packs tissue and 10 boxes nitrile gloves by Monday');
  assert.deepEqual(q.map((x) => [x.quantity, x.unit, x.name.toLowerCase()]), [
    [40, 'carton', 'a4 paper'],
    [20, 'pack', 'tissue'],
    [10, 'box', 'nitrile gloves'],
  ]);
});

test('extractDate understands weekdays, tomorrow and dd/mm', () => {
  const base = new Date('2026-12-10T10:00:00Z'); // Thursday
  assert.equal(extractDate('can deliver tomorrow', base), '2026-12-11');
  assert.equal(extractDate('delivery Monday', base), '2026-12-14');
  assert.equal(extractDate('by 18/12', base), '2026-12-18');
  assert.equal(extractDate('no date here', base), null);
});

test('extractRef finds a Jira key', () => {
  assert.equal(extractRef('Re: FS-12 quote'), 'FS-12');
  assert.equal(extractRef('hello'), null);
});

test('benchmark gives a range and judges quotes', () => {
  const now = Date.parse('2026-12-10T00:00:00Z');
  const obs = [9000, 9500, 9800, 10000, 10500].map((p, i) => ({ item: 'A4 paper', city: 'Abuja', unitPrice: p, unit: 'carton', source: i ? 'network' : 'runner', at: '2026-12-01T00:00:00Z' }));
  const bm = benchmark(obs, { item: 'A4 paper carton', city: 'Abuja', unit: 'carton', now });
  assert.equal(bm.n, 5);
  assert.equal(bm.median, 9800);
  assert.equal(judge(13000, bm), 'high');
  assert.equal(judge(9900, bm), 'fair');
  assert.equal(judge(8000, bm), 'good');
  assert.equal(benchmark(obs, { item: 'diesel', now }), null);
});

test('matching links a quote to the request and ranks quotes', () => {
  assert.equal(pickRequest({ ref: null, openRequests: [{ issueKey: 'FS-1', sentAt: '2026-12-01' }, { issueKey: 'FS-2', sentAt: '2026-12-05' }] }), 'FS-2');
  assert.equal(pickRequest({ ref: 'FS-1', openRequests: [] }), 'FS-1');
  const items = [{ name: 'A4 paper', quantity: 40 }, { name: 'tissue paper', quantity: 20 }];
  const lines = matchLines(items, [{ name: 'A4 paper', unitPrice: 9800 }, { name: 'Tissue', unitPrice: 4500 }]);
  assert.equal(lines[1].requestItem, 'tissue paper');
  const t = quoteTotal(items, lines);
  assert.deepEqual(t, { total: 40 * 9800 + 20 * 4500, covered: 2, of: 2 });
  const ranked = rankQuotes([{ id: 'a', covered: 1, total: 100 }, { id: 'b', covered: 2, total: 900 }, { id: 'c', covered: 2, total: 800 }]);
  assert.deepEqual(ranked.map((q) => q.id), ['c', 'b', 'a']);
});

test('similarity ignores units and plurals', () => {
  assert.ok(similarity('cartons of A4 paper', 'A4 paper') >= 0.99);
});

test('normalize handles Telegram, WhatsApp and email payloads', () => {
  const tg = normalize('telegram', { message: { message_id: 5, date: 1765360000, chat: { id: 77 }, from: { id: 77, first_name: 'Musa' }, text: 'A4 9800' } });
  assert.equal(tg[0].channel, 'telegram');
  assert.equal(tg[0].senderName, 'Musa');
  const wa = normalize('whatsapp', { entry: [{ changes: [{ value: { contacts: [{ wa_id: '2348012345678', profile: { name: 'Ada Supplies' } }], messages: [{ from: '2348012345678', id: 'x1', timestamp: '1765360000', type: 'audio', audio: { id: 'm1' } }] } }] }] });
  assert.equal(wa[0].senderName, 'Ada Supplies');
  assert.equal(wa[0].audio.mediaId, 'm1');
  const em = normalize('email', { from: 'Kemi <kemi@shop.ng>', subject: 'Quote FS-3', text: 'Paper 9,500' });
  assert.equal(em[0].senderId, 'kemi@shop.ng');
  assert.match(em[0].text, /FS-3/);
});

test('splitOrder finds savings across suppliers', () => {
  const { splitOrder } = require('../src/lib/match');
  const items = [{ name: 'A4 paper', quantity: 40 }, { name: 'gloves', quantity: 10 }];
  const quotes = [
    { supplierId: 'a', supplierName: 'A', covered: 2, total: 40 * 9600 + 10 * 7900, lines: [{ requestItem: 'A4 paper', unitPrice: 9600 }, { requestItem: 'gloves', unitPrice: 7900 }] },
    { supplierId: 'b', supplierName: 'B', covered: 1, total: 6400 * 10, lines: [{ requestItem: 'gloves', unitPrice: 6400 }] },
  ];
  const s = splitOrder(items, quotes);
  assert.equal(s.saving, 15000);
  assert.deepEqual(s.suppliers.sort(), ['A', 'B']);
  assert.equal(splitOrder(items, [quotes[0]]), null);
});
