'use strict';
// End-to-end flow with Forge platform modules replaced by in-memory fakes:
// client request -> RFQ -> two supplier quotes -> compare -> approve -> late -> chase -> delivered.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

const db = new Map();
const calls = { jira: [], sent: [] };
let issueN = 0;
const fakeKvs = {
  kvs: {
    get: async (k) => db.get(k),
    set: async (k, v) => { if (!/^(?!\s+$)[a-zA-Z0-9:._\s\-#]+$/.test(k)) throw new Error(`INVALID_KEY ${k}`); db.set(k, JSON.parse(JSON.stringify(v))); },
    delete: async (k) => { db.delete(k); },
    query: () => {
      let prefix = '';
      const qb = {
        where: (_, c) => { prefix = c.prefix; return qb; },
        limit: () => qb, cursor: () => qb,
        getMany: async () => ({ results: [...db.keys()].filter((k) => k.startsWith(prefix)).sort().map((key) => ({ key, value: db.get(key) })) }),
      };
      return qb;
    },
  },
  WhereConditions: { beginsWith: (prefix) => ({ prefix }) },
};
const json = (o, status = 200) => ({ ok: status < 300, status, text: async () => JSON.stringify(o), json: async () => o });
const fakeApi = {
  route: (s, ...v) => s.reduce((a, p, i) => a + p + (i < v.length ? v[i] : ''), ''),
  asApp: () => ({
    requestJira: async (path, init) => {
      calls.jira.push({ path, method: init.method, body: init.body && JSON.parse(init.body) });
      if (init.method === 'POST' && path === '/rest/api/3/issue') { issueN += 1; return json({ key: `FS-${issueN}` }, 201); }
      return json({}, 201);
    },
    requestConfluence: async () => json({ results: [] }),
  }),
  fetch: async (url, init) => { calls.sent.push({ url, body: init && init.body }); return json({ ok: true }); },
};
const origLoad = Module._load;
Module._load = function (req, ...rest) {
  if (req === '@forge/kvs') return fakeKvs;
  if (req === '@forge/api') return fakeApi;
  return origLoad.call(this, req, ...rest);
};
delete process.env.GROQ_API_KEY; // use the rule parser: deterministic
process.env.WHATSAPP_TOKEN = 't'; process.env.WHATSAPP_PHONE_ID = 'p'; process.env.TELEGRAM_BOT_TOKEN = 'b';

const svc = require('../src/services');
const store = require('../src/lib/store');
const seed = require('../src/seed');

const send = (channel, senderId, senderName, text) => svc.processMessage({ id: `t${Math.random()}`, channel, senderId, senderName, chatId: senderId, text, receivedAt: new Date().toISOString() });

test('full procurement flow', async () => {
  await seed.run(svc, store);
  const r1 = await send('whatsapp', '2348012345678', 'Bola', 'Good morning, we need 40 cartons of A4 paper, 20 packs of toilet tissue and 10 boxes of nitrile gloves by Monday.');
  assert.equal(r1.status, 'done', r1.error);
  assert.equal(r1.result, 'created FS-1');
  const req = await svc.getRequest('FS-1');
  assert.equal(req.items.length, 3);

  const rfq = await svc.sendRfq('FS-1');
  assert.ok(rfq.suppliers.length >= 2, JSON.stringify(rfq));

  const q1 = await send('whatsapp', '2348000000001', 'Wuse Office Mart', 'A4 paper 9,600 per carton, tissue 4,400 per pack, gloves 7,900 per box. We can deliver Friday.');
  assert.equal(q1.result, 'quote recorded on FS-1', q1.error);
  const q2 = await send('telegram', '900000002', 'CleanPro Hygiene', 'A4 paper 9,900/carton\nTissue 4,300/pack\nnitrile gloves 6,400/box. Delivery tomorrow.');
  assert.equal(q2.result, 'quote recorded on FS-1', q2.error);

  const cmp = await svc.compareQuotes('FS-1');
  assert.equal(cmp.quotes.length, 2);
  assert.equal(cmp.best.supplierName, 'CleanPro Hygiene');
  const wuse = cmp.quotes.find((q) => q.supplierName === 'Wuse Office Mart');
  assert.equal(wuse.lines.find((l) => /gloves/i.test(l.name)).verdict, 'high'); // 7,900 vs ~6,500 market
  const cp = cmp.quotes.find((q) => q.supplierName === 'CleanPro Hygiene');
  assert.equal(cp.lines.find((l) => /gloves/i.test(l.name)).verdict, 'fair');
  assert.ok(cmp.split && cmp.split.saving > 0);

  const ap = await svc.approveQuote('FS-1', 'CleanPro Hygiene');
  assert.equal(ap.supplier, 'CleanPro Hygiene');
  // make it late, then the hourly job chases it
  const d = await store.get('delivery:FS-1');
  d.promisedDate = '2020-01-01';
  await store.set('delivery:FS-1', d);
  const chased = await svc.chaseOverdue();
  assert.equal(chased.length, 1);
  assert.equal(chased[0].chased, true);

  const done = await send('telegram', '900000002', 'CleanPro Hygiene', 'Delivered FS-1 this morning');
  assert.equal(done.result, 'marked FS-1 delivered', done.error);
  const sc = await svc.scorecard('cleanpro-hygiene');
  assert.equal(sc.delivered, 1);
  assert.equal(sc.onTimeRate, 0);

  const runner = await (async () => { await store.set(store.contactKey('whatsapp', '2348099999999'), { role: 'runner', refId: 'Sani' }); return send('whatsapp', '2348099999999', 'Sani', 'Wuse market: A4 paper 9,700 per carton'); })();
  assert.match(runner.result, /logged 1 market price/);
  const em = await send('email', 'sales@garki-demo.ng', 'Garki General Stores', 'Re: FS-1 A4 paper 9,750 per carton, tissue 4,350 per pack, gloves 6,900 per box. Delivery Monday.');
  assert.equal(em.status, 'done', em.error);
  assert.ok(calls.sent.length > 5);

  // A known supplier can also place a purchase request (no prices in it).
  const sr = await send('whatsapp', '2348000000001', 'Wuse Office Mart', 'Hi, we need 20 packs of tissue and 5 cartons of A4 paper by Monday');
  assert.match(sr.result, /^created FS-\d+/, sr.error || sr.result);
  // ...and that doesn't wipe their supplier record.
  const wuse2 = await store.get('supplier:wuse-office-mart');
  assert.ok(wuse2 && wuse2.whatsapp, JSON.stringify(wuse2));
});
