'use strict';
// Seeds demo data: sample market prices and three suppliers. Everything seeded is labelled as sample.
const sample = require('../data/sample-prices.json');

const SUPPLIERS = [
  { name: 'Wuse Office Mart', city: 'Abuja', categories: ['office supplies', 'IT and printing'], whatsapp: '2348000000001', notes: 'Demo supplier' },
  { name: 'CleanPro Hygiene', city: 'Abuja', categories: ['cleaning and hygiene', 'medical and lab'], telegram: '900000002', notes: 'Demo supplier' },
  { name: 'Garki General Stores', city: 'Abuja', categories: ['office supplies', 'cleaning and hygiene', 'food and catering'], email: 'sales@garki-demo.ng', notes: 'Demo supplier' },
];

async function run(svc, store) {
  let n = 0;
  const now = Date.now();
  for (const it of sample.items) {
    for (let i = 0; i < it.prices.length; i += 1) {
      const city = i % 3 === 2 ? 'Lagos' : 'Abuja';
      const at = new Date(now - (i * 5 + 1) * 864e5).toISOString();
      await store.set(`price:${it.item.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)}:seed-${i}`, { item: it.item, unit: it.unit, unitPrice: it.prices[i], city, source: 'sample', at });
      n += 1;
    }
  }
  for (const s of SUPPLIERS) await svc.saveSupplier(s);
  return { prices: n, suppliers: SUPPLIERS.length };
}

module.exports = { run, SUPPLIERS };
