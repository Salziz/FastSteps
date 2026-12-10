'use strict';
// Thin wrapper over Forge key-value storage.
const { kvs, WhereConditions } = require('@forge/kvs');

async function list(prefix, max = 500) {
  const out = [];
  let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    for (const r of page.results) out.push(r.value);
    cursor = page.nextCursor;
  } while (cursor && out.length < max);
  return out;
}

const DEFAULT_CONFIG = { projectKey: 'FS', issueType: 'Task', spaceKey: '', city: 'Abuja', agencyName: 'FastSteps' };

// Forge KVS keys allow only letters, digits, : . _ - # and spaces, so emails and other ids are escaped.
const safe = (s) => String(s).replace(/[^a-zA-Z0-9:._#-]/g, (c) => `_${c.charCodeAt(0).toString(16)}_`);
const contactKey = (channel, senderId) => `contact:${channel}:${safe(senderId)}`;

module.exports = {
  safe,
  contactKey,
  get: (k) => kvs.get(k),
  set: (k, v) => kvs.set(k, v),
  del: (k) => kvs.delete(k),
  list,
  async config() { return { ...DEFAULT_CONFIG, ...((await kvs.get('config')) || {}) }; },
  async saveConfig(patch) { const c = { ...(await module.exports.config()), ...patch }; await kvs.set('config', c); return c; },
  stamp: () => new Date().toISOString(),
  // keys sortable by time
  tkey: (prefix, id) => `${prefix}:${Date.now().toString(36).padStart(9, '0')}-${String(id || Math.random().toString(36).slice(2, 8)).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)}`,
};
