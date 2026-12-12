'use strict';
// Core procurement logic, shared by the inbound processor, the UI resolvers and the Rovo agent actions.
const store = require('./lib/store');
const ai = require('./lib/ai');
const jira = require('./lib/atlassian');
const msg = require('./lib/messaging');
const { benchmark, judge } = require('./lib/benchmark');
const { pickRequest, matchLines, quoteTotal, rankQuotes, splitOrder } = require('./lib/match');
const { slugify, similarity, formatNaira } = require('./lib/text');

const { adf } = jira;
const today = () => new Date().toISOString().slice(0, 10);

// ---------- contacts and suppliers ----------
async function contactFor(channel, senderId) {
  return store.get(store.contactKey(channel, senderId));
}

async function listSuppliers() { return store.list('supplier:'); }

// Telegram chat IDs are numbers (groups start with -). Drops anything else typed, e.g. "ID 123".
function tgId(v) {
  const m = String(v || '').match(/-?\d{5,}/);
  return m ? m[0] : '';
}

async function saveSupplier(s) {
  const id = s.id || slugify(s.name);
  const supplier = { id, name: s.name, city: s.city || '', categories: s.categories || [], whatsapp: s.whatsapp || '', telegram: tgId(s.telegram), email: (s.email || '').toLowerCase(), notes: s.notes || '' };
  await store.set(`supplier:${id}`, supplier);
  if (supplier.whatsapp) await store.set(store.contactKey('whatsapp', supplier.whatsapp.replace(/\D/g, '')), { role: 'supplier', refId: id });
  if (supplier.telegram) await store.set(store.contactKey('telegram', supplier.telegram), { role: 'supplier', refId: id });
  if (supplier.email) await store.set(store.contactKey('email', supplier.email), { role: 'supplier', refId: id });
  return supplier;
}

// New supplier from a message. If one with the same name exists, add this contact to it instead of replacing it.
async function autoSupplier(m) {
  const field = m.channel === 'whatsapp' ? 'whatsapp' : m.channel;
  const existing = await store.get(`supplier:${slugify(m.senderName)}`);
  return saveSupplier({ ...(existing || { name: m.senderName }), [field]: m.senderId });
}

async function findSupplierByName(name) {
  const all = await listSuppliers();
  let best = null; let score = 0;
  for (const s of all) { const v = similarity(s.name, name); if (v > score) { score = v; best = s; } }
  return score >= 0.3 ? best : null;
}

// Preferred channel to reach a supplier.
// Prefers a channel the app is set up to send on, so a supplier with both a
// WhatsApp number and a Telegram ID is reached on whichever one works.
function reach(s) {
  const env = process.env;
  const opts = [
    s.whatsapp && ['whatsapp', s.whatsapp.replace(/\D/g, ''), !!(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_ID)],
    s.telegram && ['telegram', tgId(s.telegram) || String(s.telegram).trim(), !!env.TELEGRAM_BOT_TOKEN],
    s.email && ['email', s.email, !!env.EMAIL_SEND_URL],
  ].filter(Boolean);
  const pick = opts.find((o) => o[2]) || opts[0];
  return pick ? [pick[0], pick[1]] : [null, null];
}

// ---------- prices ----------
// Supplier prices: one current price per supplier and item (a new quote replaces the old one),
// so repeated quotes don't skew the benchmark. Market runner prices are kept as separate sightings.
async function addPrice({ item, unit, unitPrice, city, source, ref, supplierId }) {
  if (!item || !unitPrice) return null;
  const o = { item, unit: unit || null, unitPrice: Number(unitPrice), city: city || (await store.config()).city, source, ref: ref || null, supplierId: supplierId || null, at: store.stamp() };
  const base = `price:${slugify(item).slice(0, 30)}`;
  await store.set(supplierId ? `${base}:sup-${store.safe(supplierId)}` : store.tkey(base, source), o);
  return o;
}

async function allPrices() { return store.list('price:', 5000); }

async function priceBenchmark(item, city, unit, excludeSupplier) {
  const obs = await allPrices();
  return benchmark(obs, { item, city: city || (await store.config()).city, unit, excludeSupplier });
}

// ---------- requests and quotes ----------
async function getRequest(issueKey) { return store.get(`request:${issueKey}`); }
async function listQuotes(issueKey) { return store.list(`quote:${issueKey}:`); }

async function createRequest({ clientName, channel, chatId, items, neededBy, city, sourceText }) {
  const cfg = await store.config();
  const summary = `Purchase request from ${clientName}: ${items.slice(0, 3).map((i) => i.name).join(', ')}${items.length > 3 ? ` +${items.length - 3} more` : ''}`;
  const description = adf.doc(
    adf.p(`Request received by ${channel}${neededBy ? `, needed by ${neededBy}` : ''}.`),
    adf.table(['Item', 'Quantity', 'Unit', 'Category'], items.map((i) => [i.name, i.quantity ?? '-', i.unit || '-', i.category || '-'])),
    adf.p(adf.t('Original message: ', [{ type: 'strong' }]), adf.t(String(sourceText || '').slice(0, 1500))),
  );
  const issue = await jira.createIssue({ projectKey: cfg.projectKey, issueType: cfg.issueType, summary, description, duedate: neededBy || undefined, labels: ['faststeps', 'purchase-request'] });
  const request = { issueKey: issue.key, clientName, channel, chatId, items, neededBy: neededBy || null, city: city || cfg.city, status: 'collecting quotes', rfqSentTo: [], createdAt: store.stamp() };
  await store.set(`request:${issue.key}`, request);
  return request;
}

// Turn an existing Jira issue (made by a person) into a purchase request.
async function requestFromIssue(issueKey) {
  const existing = await getRequest(issueKey);
  if (existing) return existing;
  const issue = await jira.getIssue(issueKey);
  const text = `${issue.fields.summary}\n${jira.adfText(issue.fields.description)}`;
  const a = await ai.analyzeMessage({ text, roleHint: 'client' });
  const items = a.items.length ? a.items : [{ name: issue.fields.summary, quantity: 1, unit: null, category: 'other' }];
  const cfg = await store.config();
  const request = { issueKey, clientName: 'Jira issue', channel: 'jira', chatId: null, items, neededBy: issue.fields.duedate || a.neededBy, city: a.city || cfg.city, status: 'collecting quotes', rfqSentTo: [], createdAt: store.stamp() };
  await store.set(`request:${issueKey}`, request);
  await jira.addLabel(issueKey, 'purchase-request').catch(() => {});
  return request;
}

function rfqText(cfg, request) {
  const lines = request.items.map((i) => `- ${i.quantity ?? ''} ${i.unit || ''} ${i.name}`.replace(/\s+/g, ' '));
  return `${cfg.agencyName} request ${request.issueKey}\nPlease send your unit prices and delivery date for:\n${lines.join('\n')}\n${request.neededBy ? `Needed by ${request.neededBy}. ` : ''}Reply here and mention ${request.issueKey}.`;
}

async function sendRfq(issueKey) {
  const request = (await getRequest(issueKey)) || (await requestFromIssue(issueKey));
  const cfg = await store.config();
  const cats = new Set(request.items.map((i) => i.category).filter((c) => c && c !== 'other'));
  const all = await listSuppliers();
  let targets = all.filter((s) => !cats.size || (s.categories || []).some((c) => cats.has(c)));
  if (!targets.length) targets = all;
  const text = rfqText(cfg, request);
  const results = [];
  for (const s of targets) {
    const [channel, chatId] = reach(s);
    if (!channel) continue;
    const r = await msg.send(channel, chatId, text);
    results.push({ supplier: s.name, channel, sent: r.ok, note: r.skipped || r.error || null });
    const open = (await store.get(`openrfq:${s.id}`)) || [];
    await store.set(`openrfq:${s.id}`, [{ issueKey, sentAt: store.stamp() }, ...open.filter((o) => o.issueKey !== issueKey)].slice(0, 20));
  }
  request.rfqSentTo = [...new Set([...(request.rfqSentTo || []), ...results.map((r) => r.supplier)])];
  await store.set(`request:${issueKey}`, request);
  await jira.comment(issueKey, adf.p(`Request for quotes sent to ${results.length} supplier(s): ${results.map((r) => `${r.supplier} (${r.channel}${r.sent ? '' : `, not delivered: ${r.note || 'unknown'}`})`).join(', ') || 'none. Add suppliers on the FastSteps Desk page.'}`));
  return { issueKey, suppliers: results };
}

async function recordQuote({ issueKey, supplier, lines, deliveryDate, channel, raw }) {
  const request = await getRequest(issueKey);
  if (!request) throw new Error(`No purchase request ${issueKey}`);
  const matched = matchLines(request.items, lines);
  const { total, covered, of } = quoteTotal(request.items, matched);
  const withBm = [];
  for (const l of matched) {
    const bm = l.unitPrice ? await priceBenchmark(l.requestItem || l.name, request.city, l.unit, supplier.id) : null;
    withBm.push({ ...l, benchmark: bm ? { low: bm.low, median: bm.median, high: bm.high, n: bm.n } : null, verdict: judge(l.unitPrice, bm) });
    if (l.unitPrice) await addPrice({ item: l.requestItem || l.name, unit: l.unit, unitPrice: l.unitPrice, city: request.city, source: 'network', ref: issueKey, supplierId: supplier.id });
  }
  const quote = { id: `${supplier.id}`, issueKey, supplierId: supplier.id, supplierName: supplier.name, lines: withBm, total, covered, of, deliveryDate: deliveryDate || null, channel, raw: String(raw || '').slice(0, 2000), at: store.stamp() };
  await store.set(`quote:${issueKey}:${supplier.id}`, quote);
  const flags = withBm.filter((l) => l.verdict === 'high').map((l) => l.name);
  await jira.comment(issueKey,
    adf.p(adf.t(`Quote from ${supplier.name}`, [{ type: 'strong' }]), ` via ${channel}: ${formatNaira(total)} for ${covered} of ${of} items${deliveryDate ? `, delivery ${deliveryDate}` : ''}.`),
    adf.table(['Item', 'Unit price', 'Market range', 'Verdict'], withBm.map((l) => [l.name, formatNaira(l.unitPrice), l.benchmark ? `${formatNaira(l.benchmark.low)} to ${formatNaira(l.benchmark.high)} (${l.benchmark.n} prices)` : 'no data yet', l.verdict || '-'])),
    ...(flags.length ? [adf.p(`Above the usual market range: ${flags.join(', ')}.`)] : []),
  );
  return quote;
}

async function compareQuotes(issueKey) {
  const request = await getRequest(issueKey);
  const quotes = rankQuotes(await listQuotes(issueKey));
  const split = request && quotes.length > 1 ? splitOrder(request.items, quotes) : null;
  return { request, quotes, split, best: quotes[0] || null, fastest: [...quotes].filter((q) => q.deliveryDate).sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate))[0] || null };
}

async function approveQuote(issueKey, supplierIdOrName) {
  const quotes = await listQuotes(issueKey);
  const q = quotes.find((x) => x.supplierId === supplierIdOrName) || quotes.sort((a, b) => similarity(b.supplierName, supplierIdOrName) - similarity(a.supplierName, supplierIdOrName))[0];
  if (!q) throw new Error(`No quotes on ${issueKey} yet`);
  const request = await getRequest(issueKey);
  request.status = 'approved';
  request.approved = { supplierId: q.supplierId, supplierName: q.supplierName, total: q.total, at: store.stamp() };
  await store.set(`request:${issueKey}`, request);
  const promised = q.deliveryDate || request.neededBy || null;
  await store.set(`delivery:${issueKey}`, { issueKey, supplierId: q.supplierId, supplierName: q.supplierName, promisedDate: promised, delivered: false, chasedOn: null });
  await jira.comment(issueKey, adf.p(adf.t('Approved: ', [{ type: 'strong' }]), `${q.supplierName}, ${formatNaira(q.total)}${promised ? `, delivery promised ${promised}` : ''}. FastSteps will chase the supplier if the date passes.`));
  const supplier = await store.get(`supplier:${q.supplierId}`);
  if (supplier) {
    const [ch, id] = reach(supplier);
    if (ch) await msg.send(ch, id, `Good news: your quote for ${issueKey} (${formatNaira(q.total)}) is approved.${promised ? ` Please deliver by ${promised}.` : ''} Reply "delivered ${issueKey}" when done.`);
  }
  if (request.chatId && request.channel !== 'jira') await msg.send(request.channel, request.chatId, `Update on ${issueKey}: supplier selected, ${formatNaira(q.total)}${promised ? `, expected ${promised}` : ''}.`);
  return { issueKey, supplier: q.supplierName, total: q.total, promised };
}

async function markDelivered(issueKey, note) {
  const d = await store.get(`delivery:${issueKey}`);
  if (!d) return null;
  d.delivered = true;
  d.deliveredOn = today();
  d.onTime = !d.promisedDate || d.deliveredOn <= d.promisedDate;
  await store.set(`delivery:${issueKey}`, d);
  const request = await getRequest(issueKey);
  if (request) { request.status = 'delivered'; await store.set(`request:${issueKey}`, request); }
  await jira.comment(issueKey, adf.p(`Delivered by ${d.supplierName} on ${d.deliveredOn} (${d.onTime ? 'on time' : 'late'}).${note ? ` ${note}` : ''}`));
  return d;
}

// Called hourly: chase suppliers past their promised date.
async function chaseOverdue() {
  const out = [];
  for (const d of await store.list('delivery:')) {
    if (d.delivered || !d.promisedDate || d.promisedDate >= today() || d.chasedOn === today()) continue;
    out.push(await chase(d.issueKey));
  }
  return out;
}

async function chase(issueKey) {
  const d = await store.get(`delivery:${issueKey}`);
  if (!d) return { issueKey, chased: false, reason: 'no approved supplier yet' };
  const s = await store.get(`supplier:${d.supplierId}`);
  const [ch, id] = s ? reach(s) : [null, null];
  const r = ch ? await msg.send(ch, id, `Hello ${s.name}, ${issueKey} was due ${d.promisedDate || 'already'}. When will it be delivered?`) : { ok: false };
  d.chasedOn = today();
  d.chaseCount = (d.chaseCount || 0) + 1;
  await store.set(`delivery:${issueKey}`, d);
  await jira.comment(issueKey, adf.p(`Chased ${d.supplierName} by ${ch || 'no channel'} (chase ${d.chaseCount}).`));
  await jira.addLabel(issueKey, 'delivery-late').catch(() => {});
  return { issueKey, supplier: d.supplierName, chased: r.ok, channel: ch };
}

async function scorecard(supplierId) {
  const s = await store.get(`supplier:${supplierId}`);
  const quotes = (await store.list('quote:')).filter((q) => q.supplierId === supplierId);
  const deliveries = (await store.list('delivery:')).filter((d) => d.supplierId === supplierId);
  const done = deliveries.filter((d) => d.delivered);
  const verdicts = quotes.flatMap((q) => q.lines.map((l) => l.verdict)).filter(Boolean);
  return {
    supplier: s,
    quotes: quotes.length,
    wins: deliveries.length,
    delivered: done.length,
    onTimeRate: done.length ? Math.round((done.filter((d) => d.onTime).length / done.length) * 100) : null,
    pricesAboveMarket: verdicts.filter((v) => v === 'high').length,
    pricesCompared: verdicts.length,
    recent: quotes.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5).map((q) => ({ issueKey: q.issueKey, total: q.total, at: q.at.slice(0, 10) })),
  };
}

// ---------- inbound message processing ----------
async function processMessage(m) {
  const log = { ...m, status: 'received' };
  const logKey = store.tkey('msg', m.id);
  const reply = async (text) => {
    const r = await msg.send(m.channel, m.chatId, text);
    if (!r.ok) log.result = `${log.result || ''} (reply not sent: ${r.error || r.skipped || 'unknown'})`;
  };
  await store.set(logKey, log);
  try {
    if (m.audio && !m.text) {
      const audio = await msg.downloadAudio(m.audio);
      const words = audio ? await ai.transcribe(audio) : null;
      m.text = words || '';
      log.transcript = words;
    }
    const contact = await contactFor(m.channel, m.senderId);
    const role = contact && contact.role;
    const a = await ai.analyzeMessage({ text: m.text, roleHint: role });
    log.analysis = { type: a.type, items: a.items, engine: a.engine, summary: a.summary, aiError: a.aiError || null };

    if (role === 'runner' || a.type === 'market_price') {
      const saved = [];
      for (const it of a.items.filter((i) => i.unitPrice)) saved.push(await addPrice({ item: it.name, unit: it.unit, unitPrice: it.unitPrice, city: a.city, source: 'runner' }));
      log.result = `logged ${saved.length} market price(s)`;
      if (saved.length) await reply(`Logged ${saved.length} price(s): ${saved.map((s) => `${s.item} ${formatNaira(s.unitPrice)}`).join(', ')}. Thank you!`);
    } else if (role === 'supplier' && /\bdeliver(ed)?\b/i.test(m.text) && a.type !== 'supplier_quote') {
      const key = a.ref || (((await store.get(`openrfq:${contact.refId}`)) || [])[0] || {}).issueKey;
      const d = key ? await markDelivered(key, `Supplier said: "${m.text.slice(0, 200)}"`) : null;
      log.result = d ? `marked ${key} delivered` : 'delivery note, no matching order';
    } else if (a.type === 'client_request' && a.items.length && !a.items.some((i) => i.unitPrice)) {
      // A request with no prices is a purchase request, even from someone we also buy from.
      const req = await createRequest({ clientName: m.senderName, channel: m.channel, chatId: m.chatId, items: a.items, neededBy: a.neededBy, city: a.city, sourceText: m.text });
      if (!contact) await store.set(store.contactKey(m.channel, m.senderId), { role: 'client', refId: m.senderName });
      log.result = `created ${req.issueKey}`;
      log.issueKey = req.issueKey;
      await reply(`Thanks ${m.senderName}, we have your request (${req.issueKey}, ${req.items.length} item(s)). We'll come back with the best quote.`);
    } else if (role === 'supplier' || a.type === 'supplier_quote') {
      const supplier = role === 'supplier' ? await store.get(`supplier:${contact.refId}`) : await autoSupplier(m);
      const open = (await store.get(`openrfq:${supplier.id}`)) || [];
      const issueKey = pickRequest({ ref: a.ref, openRequests: open });
      const lines = a.items.filter((i) => i.unitPrice).map((i) => ({ name: i.name, unit: i.unit, unitPrice: i.unitPrice }));
      if (issueKey && lines.length && (await getRequest(issueKey))) {
        const q = await recordQuote({ issueKey, supplier, lines, deliveryDate: a.deliveryDate, channel: m.channel, raw: m.text });
        log.result = `quote recorded on ${issueKey}`;
        await reply(`Thank you ${supplier.name}. Your quote for ${issueKey} is recorded: ${formatNaira(q.total)} for ${q.covered} of ${q.of} items.`);
      } else {
        for (const l of lines) await addPrice({ item: l.name, unit: l.unit, unitPrice: l.unitPrice, city: a.city, source: 'network', supplierId: supplier.id });
        log.result = lines.length ? 'prices saved, no open request matched' : 'supplier message, nothing to record';
      }
    } else if (a.type === 'client_request' && a.items.length) {
      const req = await createRequest({ clientName: m.senderName, channel: m.channel, chatId: m.chatId, items: a.items, neededBy: a.neededBy, city: a.city, sourceText: m.text });
      if (!contact) await store.set(store.contactKey(m.channel, m.senderId), { role: 'client', refId: m.senderName });
      log.result = `created ${req.issueKey}`;
      log.issueKey = req.issueKey;
      await reply(`Thanks ${m.senderName}, we have your request (${req.issueKey}, ${req.items.length} item(s)). We'll come back with the best quote.`);
    } else {
      log.result = 'no action';
    }
    log.status = 'done';
  } catch (e) {
    console.error('processMessage failed', e);
    log.status = 'error';
    log.error = e.message;
  }
  await store.set(logKey, log);
  return log;
}

// ---------- Confluence ----------
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function publishConfluence() {
  const cfg = await store.config();
  if (!cfg.spaceKey) throw new Error('Set a Confluence space key on the FastSteps Desk setup tab first');
  const obs = await allPrices();
  const items = [...new Set(obs.map((o) => o.item.toLowerCase()))].sort();
  const rows = [];
  for (const it of items) {
    const bm = benchmark(obs, { item: it, city: cfg.city });
    if (bm) rows.push(`<tr><td>${esc(it)}</td><td>${esc(bm.unit || '')}</td><td>${formatNaira(bm.low)} to ${formatNaira(bm.high)}</td><td>${formatNaira(bm.median)}</td><td>${bm.n}</td><td>${esc(Object.entries(bm.sources).map(([k, v]) => `${k} ${v}`).join(', '))}</td></tr>`);
  }
  const brief = `<p>Market prices for consumables in ${esc(cfg.city)}, from the last 60 days of supplier quotes, market runner reports and seeded sample data. Updated ${today()} by FastSteps Procurement Desk.</p>
<table><tbody><tr><th>Item</th><th>Unit</th><th>Usual range</th><th>Median</th><th>Prices</th><th>Sources</th></tr>${rows.join('')}</tbody></table>`;
  await jira.upsertPage(cfg.spaceKey, `${cfg.agencyName} price brief`, brief);
  const suppliers = await listSuppliers();
  for (const s of suppliers) {
    const sc = await scorecard(s.id);
    const html = `<p><strong>${esc(s.name)}</strong>, ${esc(s.city)}. Categories: ${esc((s.categories || []).join(', ') || 'not set')}.</p>
<table><tbody><tr><th>Quotes sent</th><td>${sc.quotes}</td></tr><tr><th>Orders won</th><td>${sc.wins}</td></tr><tr><th>Delivered</th><td>${sc.delivered}</td></tr><tr><th>On-time rate</th><td>${sc.onTimeRate == null ? 'no deliveries yet' : `${sc.onTimeRate}%`}</td></tr><tr><th>Prices above market</th><td>${sc.pricesAboveMarket} of ${sc.pricesCompared}</td></tr></tbody></table>
<p>Recent quotes: ${sc.recent.map((r) => `${esc(r.issueKey)} ${formatNaira(r.total)} (${r.at})`).join('; ') || 'none yet'}.</p>${s.notes ? `<p>Notes: ${esc(s.notes)}</p>` : ''}`;
    await jira.upsertPage(cfg.spaceKey, `Supplier: ${s.name}`, html);
  }
  await store.saveConfig({ lastPublished: store.stamp() });
  return { pages: 1 + suppliers.length };
}

// Clears test activity (messages, requests, quotes, deliveries, supplier prices). Keeps suppliers,
// settings and sample prices. Jira issues are not deleted.
async function resetActivity() {
  const { kvs, WhereConditions } = require('@forge/kvs');
  let n = 0;
  for (const prefix of ['msg:', 'request:', 'quote:', 'delivery:', 'openrfq:', 'price:']) {
    let cursor;
    do {
      let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
      if (cursor) q = q.cursor(cursor);
      const page = await q.getMany();
      for (const r of page.results) {
        if (prefix === 'price:' && r.value && r.value.source === 'sample') continue;
        await kvs.delete(r.key); n += 1;
      }
      cursor = page.nextCursor;
    } while (cursor);
  }
  return { removed: n };
}

module.exports = {
  resetActivity,
  contactFor, listSuppliers, saveSupplier, findSupplierByName, addPrice, allPrices, priceBenchmark,
  getRequest, listQuotes, createRequest, requestFromIssue, sendRfq, recordQuote, compareQuotes, approveQuote,
  markDelivered, chase, chaseOverdue, scorecard, processMessage, publishConfluence, today,
};
