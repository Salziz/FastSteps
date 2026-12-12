'use strict';
// Forge entry points. Each export is referenced by a function in manifest.yml.
const Resolver = require('@forge/resolver').default;
const { Queue } = require('@forge/events');
const { webTrigger } = require('@forge/api');
const crypto = require('crypto');
const { normalize } = require('./lib/normalize');
const store = require('./lib/store');
const svc = require('./services');
const ai = require('./lib/ai');
const { formatNaira } = require('./lib/text');
const seed = require('./seed');

const queue = new Queue({ key: 'inbound-queue' });
const json = (statusCode, obj) => ({ statusCode, headers: { 'Content-Type': ['application/json'] }, body: JSON.stringify(obj) });
const q1 = (req, k) => (req.queryParameters && req.queryParameters[k] && req.queryParameters[k][0]) || null;

function secretOk(given) {
  const want = process.env.INBOUND_SECRET;
  if (!want) return true; // not configured yet: open for first-time setup
  if (!given) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------- 1. Web trigger: every channel posts here ----------
exports.inbound = async (req) => {
  const channel = q1(req, 'ch');
  // WhatsApp webhook verification handshake
  if (String(req.method || '').toUpperCase() === 'GET' && q1(req, 'hub.mode') === 'subscribe') {
    const want = String(process.env.WHATSAPP_VERIFY_TOKEN || '').trim();
    const given = String(q1(req, 'hub.verify_token') || '').trim();
    if (want && given === want) return { statusCode: 200, headers: { 'Content-Type': ['text/plain'] }, body: q1(req, 'hub.challenge') || '' };
    console.warn('whatsapp verify failed:', want ? 'token mismatch' : 'WHATSAPP_VERIFY_TOKEN not set');
    return json(403, { error: want ? 'bad verify token' : 'WHATSAPP_VERIFY_TOKEN not set' });
  }
  const tgSecret = req.headers && (req.headers['x-telegram-bot-api-secret-token'] || [])[0];
  if (!secretOk(q1(req, 'key') || tgSecret)) return json(401, { error: 'unauthorised' });
  let body;
  try { body = JSON.parse(req.body || '{}'); } catch (e) { return json(400, { error: 'invalid JSON' }); }
  if (channel === 'whatsapp') {
    // Delivery receipts: log failures so `forge logs` shows why a reply never arrived.
    for (const e of body.entry || []) for (const c of e.changes || []) for (const st of (c.value && c.value.statuses) || []) {
      if (st.status === 'failed') console.error('whatsapp delivery failed to', st.recipient_id, JSON.stringify(st.errors || []).slice(0, 400));
    }
  }
  const messages = normalize(channel, body);
  if (messages.length) await queue.push(messages.map((m) => ({ body: { message: m } })));
  return json(200, { ok: true, queued: messages.length }); // answer fast; Telegram and Meta retry slow webhooks
};

// ---------- 2. Queue consumer: AI reads the message and acts ----------
exports.processInbound = async (event) => {
  const m = (event.body || event.payload || {}).message;
  if (m) await svc.processMessage(m);
};

// ---------- 3. Hourly: chase late deliveries, refresh Confluence daily ----------
exports.hourly = async () => {
  const chased = await svc.chaseOverdue();
  const cfg = await store.config();
  if (cfg.spaceKey && (!cfg.lastPublished || cfg.lastPublished.slice(0, 10) < svc.today())) {
    await svc.publishConfluence().catch((e) => console.error('publish failed', e.message));
  }
  console.log(`hourly: chased ${chased.length}`);
};

// ---------- 4. Rovo agent actions ----------
const issueFrom = (payload) => payload.issueKey || (payload.context && payload.context.jira && payload.context.jira.issueKey);

exports.actionPriceBenchmark = async (payload) => {
  const bm = await svc.priceBenchmark(payload.item, payload.city);
  const note = await ai.researchNote(payload.item, payload.city || (await store.config()).city).catch(() => null);
  if (!bm) return `No price data yet for "${payload.item}". Ask a supplier for a quote or send a market runner.${note ? ` Context: ${note}` : ''}`;
  return `${payload.item} in ${bm.city}: usual range ${formatNaira(bm.low)} to ${formatNaira(bm.high)} per ${bm.unit || 'unit'}, median ${formatNaira(bm.median)}, from ${bm.n} prices (${Object.entries(bm.sources).map(([k, v]) => `${v} ${k}`).join(', ')}), latest ${String(bm.latestAt).slice(0, 10)}.${note ? ` Context: ${note}` : ''}`;
};

exports.actionFindSuppliers = async (payload) => {
  const cat = String(payload.category || '').toLowerCase();
  const all = await svc.listSuppliers();
  const hits = all.filter((s) => !cat || (s.categories || []).some((c) => c.includes(cat) || cat.includes(c)) || s.name.toLowerCase().includes(cat));
  if (!hits.length) return `No suppliers found for "${payload.category}". Known suppliers: ${all.map((s) => s.name).join(', ') || 'none'}.`;
  const lines = [];
  for (const s of hits) {
    const sc = await svc.scorecard(s.id);
    lines.push(`${s.name} (${s.city || 'city not set'}; ${(s.categories || []).join(', ')}): ${sc.quotes} quotes, ${sc.delivered} delivered, on-time ${sc.onTimeRate == null ? 'n/a' : `${sc.onTimeRate}%`}`);
  }
  return lines.join('\n');
};

exports.actionGetQuotes = async (payload) => {
  const key = issueFrom(payload);
  if (!key) return 'Which purchase request? Give me the Jira key, like FS-12.';
  const { request, quotes, best, fastest, split } = await svc.compareQuotes(key);
  if (!request) return `${key} is not a purchase request yet. I can turn it into one: ask me to send requests for quotes.`;
  if (!quotes.length) return `${key}: no quotes yet. Requests for quotes went to: ${request.rfqSentTo.join(', ') || 'nobody yet'}.`;
  const rows = quotes.map((q) => `${q.supplierName}: ${formatNaira(q.total)} for ${q.covered}/${q.of} items, delivery ${q.deliveryDate || 'not stated'}; above-market items: ${q.lines.filter((l) => l.verdict === 'high').map((l) => l.name).join(', ') || 'none'}`);
  return `${key} (${request.items.length} items, status ${request.status}):\n${rows.join('\n')}\nCheapest full quote: ${best ? best.supplierName : 'n/a'}. Fastest: ${fastest ? `${fastest.supplierName} (${fastest.deliveryDate})` : 'n/a'}.${split ? `\nSplit order option: ${split.lines.map((l) => `${l.item} from ${l.supplierName}`).join(', ')} = ${formatNaira(split.total)}, saving ${formatNaira(split.saving)} versus ${split.versus}.` : ''}`;
};

exports.actionSendRfq = async (payload) => {
  const key = issueFrom(payload);
  if (!key) return 'Which issue should I send requests for quotes for?';
  const r = await svc.sendRfq(key);
  return `Sent the request for ${key} to ${r.suppliers.length} supplier(s): ${r.suppliers.map((s) => `${s.supplier} by ${s.channel}${s.sent ? '' : ' (not delivered: ' + (s.note || 'error') + ')'}`).join('; ')}.`;
};

exports.actionApproveQuote = async (payload) => {
  const key = issueFrom(payload);
  const r = await svc.approveQuote(key, payload.supplierName || '');
  return `Approved ${r.supplier} for ${r.issueKey} at ${formatNaira(r.total)}${r.promised ? `, delivery promised ${r.promised}` : ''}. The supplier and client have been told.`;
};

exports.actionChaseSupplier = async (payload) => {
  const r = await svc.chase(issueFrom(payload));
  return r.chased ? `Chased ${r.supplier} on ${r.channel} about ${r.issueKey}.` : `Could not chase for ${r.issueKey}: ${r.reason || 'the supplier has no reachable channel'}.`;
};

exports.actionLogMarketPrice = async (payload) => {
  const o = await svc.addPrice({ item: payload.item, unit: payload.unit, unitPrice: payload.price, city: payload.city, source: 'runner' });
  return o ? `Logged ${o.item} at ${formatNaira(o.unitPrice)}${o.unit ? ` per ${o.unit}` : ''} in ${o.city}.` : 'I need an item and a price.';
};

exports.actionSupplierScorecard = async (payload) => {
  const s = await svc.findSupplierByName(payload.supplierName || '');
  if (!s) return `I don't know a supplier called "${payload.supplierName}".`;
  const sc = await svc.scorecard(s.id);
  return `${s.name}: ${sc.quotes} quotes, ${sc.wins} orders won, ${sc.delivered} delivered, on-time ${sc.onTimeRate == null ? 'n/a' : `${sc.onTimeRate}%`}, ${sc.pricesAboveMarket} of ${sc.pricesCompared} prices above market. Recent: ${sc.recent.map((r) => `${r.issueKey} ${formatNaira(r.total)}`).join(', ') || 'none'}.`;
};

// ---------- 5. UI resolvers (issue panel and Desk page) ----------
const resolver = new Resolver();

resolver.define('issueView', async ({ payload, context }) => {
  const key = payload.issueKey || (context.extension && context.extension.issue && context.extension.issue.key);
  const { request, quotes, best, split } = await svc.compareQuotes(key);
  const delivery = await store.get(`delivery:${key}`);
  return { issueKey: key, request, quotes, bestId: best && best.id, split, delivery };
});
resolver.define('makeRequest', async ({ payload }) => svc.requestFromIssue(payload.issueKey));
resolver.define('sendRfq', async ({ payload }) => svc.sendRfq(payload.issueKey));
resolver.define('approve', async ({ payload }) => svc.approveQuote(payload.issueKey, payload.supplierId));
resolver.define('delivered', async ({ payload }) => svc.markDelivered(payload.issueKey));
resolver.define('chase', async ({ payload }) => svc.chase(payload.issueKey));

resolver.define('desk', async () => {
  const cfg = await store.config();
  const messages = (await store.list('msg:', 300)).slice(-30).reverse();
  const suppliers = await svc.listSuppliers();
  const obs = await svc.allPrices();
  const items = [...new Set(obs.map((o) => o.item.toLowerCase()))].sort();
  const { benchmark } = require('./lib/benchmark');
  const prices = items.map((it) => benchmark(obs, { item: it, city: cfg.city })).filter(Boolean);
  let url = null;
  try { url = await webTrigger.getUrl('inbound-webtrigger'); } catch (e) { url = null; }
  return {
    config: cfg, messages, suppliers, prices, inboundUrl: url,
    channels: { ai: ai.hasKey(), telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN), whatsapp: Boolean(process.env.WHATSAPP_TOKEN), email: Boolean(process.env.EMAIL_SEND_URL), secret: Boolean(process.env.INBOUND_SECRET) },
  };
});
resolver.define('saveConfig', async ({ payload }) => store.saveConfig(payload));
resolver.define('saveSupplier', async ({ payload }) => svc.saveSupplier(payload));
resolver.define('deleteSupplier', async ({ payload }) => { await store.del(`supplier:${payload.id}`); return true; });
resolver.define('addRunner', async ({ payload }) => { await store.set(store.contactKey(payload.channel, payload.senderId), { role: 'runner', refId: payload.name }); return true; });
// Lets judges try the full flow without a phone: runs the same pipeline as a real message.
resolver.define('simulate', async ({ payload }) => {
  const [m] = normalize('demo', payload);
  return svc.processMessage(m);
});
resolver.define('seedDemo', async () => seed.run(svc, store));
resolver.define('resetActivity', async () => svc.resetActivity());
resolver.define('publish', async () => svc.publishConfluence());

exports.resolver = resolver.getDefinitions();
