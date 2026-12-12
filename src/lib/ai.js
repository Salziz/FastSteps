'use strict';
// AI calls (Groq, OpenAI-compatible API). Falls back to the rule parser when no key is set
// or the call fails, so the app keeps working in a demo without a key.
const api = require('@forge/api');
const rules = require('./rules');

const GROQ = 'https://api.groq.com/openai/v1';
const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';

const CATEGORIES = ['office supplies', 'cleaning and hygiene', 'food and catering', 'medical and lab', 'fuel and energy', 'packaging', 'IT and printing', 'spare parts and tools', 'other'];

function hasKey() { return Boolean(process.env.GROQ_API_KEY); }

async function chatJson(system, user) {
  const res = await api.fetch(`${GROQ}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }),
  });
  if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return JSON.parse(data.choices[0].message.content);
}

const SYSTEM = `You read messages sent to FastSteps, a Nigerian procurement agency that buys consumables for clients.
Return JSON only, with this shape:
{"type": "client_request" | "supplier_quote" | "delivery_update" | "market_price" | "other",
 "items": [{"name": string, "quantity": number|null, "unit": string|null, "unitPrice": number|null, "category": string}],
 "deliveryDate": "YYYY-MM-DD"|null, "neededBy": "YYYY-MM-DD"|null, "city": string|null, "ref": string|null, "summary": string}
Rules:
- name: a short, plain product name a buyer would search for, e.g. "A4 paper 80gsm", "nitrile gloves", "diesel".
- unit: singular, e.g. "carton", "pack", "box", "litre", "bag".
- unitPrice: naira per unit, only if the message states it. Never guess a price. Convert "9.8k" to 9800.
- If a price is for several units ("2 cartons for 19,000"), divide to get the unit price.
- category: one of ${CATEGORIES.join(', ')}.
- ref: a reference like "FS-12" if one appears.
- Dates are relative to today's date given below. "Thursday" means the next Thursday.
- summary: one short sentence of what the sender wants or offers.`;

// The AI must not invent prices: keep a price only if its digits appear in the message.
function pricesAreInText(items, text) {
  const digits = String(text).replace(/[,\s]/g, '');
  return items.map((it) => {
    if (it.unitPrice == null) return it;
    const p = Math.round(it.unitPrice);
    const k = p % 1000 === 0 ? `${p / 1000}k` : null;
    const ok = digits.includes(String(p)) || (k && digits.toLowerCase().includes(k)) || digits.includes(String(p / 1000)) || /for\s*\d/.test(text);
    return ok ? it : { ...it, unitPrice: null, note: 'price not found in message' };
  });
}

function ruleAnalyze(text, roleHint, today) {
  const prices = rules.extractPrices(text);
  const qty = rules.extractQuantities(text);
  const date = rules.extractDate(text, new Date(today));
  let type = 'other';
  if (roleHint === 'runner' && prices.length) type = 'market_price';
  else if (prices.length) type = 'supplier_quote';
  else if (qty.length && /\b(need|want|require|request|supply|buy|order)\b/i.test(text)) type = 'client_request';
  else if (/\bdeliver(ed|y)?\b|\barriv/i.test(text)) type = 'delivery_update';
  const items = type === 'client_request'
    ? qty.map((q) => ({ ...q, unitPrice: null, category: 'other' }))
    : prices.map((p) => ({ ...p, quantity: null, category: 'other' }));
  return { type, items, deliveryDate: type === 'client_request' ? null : date, neededBy: type === 'client_request' ? date : null, city: null, ref: rules.extractRef(text), summary: text.slice(0, 120), engine: 'rules' };
}

async function analyzeMessage({ text, roleHint, today = new Date().toISOString().slice(0, 10) }) {
  if (!text || !text.trim()) return { type: 'other', items: [], summary: '(empty message)', engine: 'none' };
  if (!hasKey()) return ruleAnalyze(text, roleHint, today);
  try {
    const hint = roleHint ? `The sender is a known ${roleHint}, but anyone can also send a purchase request, so classify by what the message says.` : 'The sender is not yet known.';
    const out = await chatJson(SYSTEM, `Today is ${today}. ${hint}\n\nMessage:\n${text}`);
    const items = pricesAreInText(Array.isArray(out.items) ? out.items : [], text);
    let type = out.type || 'other';
    // A "quote" with no prices that asks for goods is really a purchase request.
    if (type === 'supplier_quote' && !items.some((i) => i.unitPrice) && /\b(need|want|require|request|buy|order)\b/i.test(text)) type = 'client_request';
    return { type, items, deliveryDate: out.deliveryDate || null, neededBy: out.neededBy || null, city: out.city || null, ref: out.ref || rules.extractRef(text), summary: out.summary || '', engine: 'ai' };
  } catch (e) {
    console.error('AI analyze failed, using rules', e.message);
    return { ...ruleAnalyze(text, roleHint, today), aiError: e.message };
  }
}

// Speech to text for supplier voice notes. audio: Buffer.
async function transcribe(audio, filename = 'voice.ogg', mime = 'audio/ogg') {
  if (!hasKey()) return null;
  const boundary = `----faststeps${Date.now()}`;
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\nwhisper-large-v3-turbo\r\n` +
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const res = await api.fetch(`${GROQ}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    body: Buffer.concat([head, audio, tail]),
  });
  if (!res.ok) throw new Error(`Transcribe ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).text;
}

// Free-form answer for the agent's market research action.
async function researchNote(item, city) {
  if (!hasKey()) return null;
  const out = await chatJson(
    'You are a Nigerian procurement analyst. Return JSON {"note": string}. Give a short note on what affects the price of the item in the city now (supply, FX, fuel, season). Do not state specific prices.',
    `Item: ${item}. City: ${city}.`,
  );
  return out.note;
}

module.exports = { analyzeMessage, transcribe, researchNote, ruleAnalyze, pricesAreInText, CATEGORIES, hasKey };
