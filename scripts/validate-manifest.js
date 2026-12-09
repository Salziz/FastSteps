// Validates manifest.yml against the official Forge manifest JSON schema (from @forge/manifest).
const fs = require('fs');
const yaml = require('js-yaml');
const Ajv = require('ajv');
const path = require('path');
const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '../node_modules/@forge/manifest/out/schema/manifest-schema.json'), 'utf8'));
const manifest = yaml.load(fs.readFileSync('manifest.yml', 'utf8'));
const ajv = new Ajv({ allErrors: true, strict: false });
ajv.addFormat('uri', true);
const ok = ajv.validate(schema, manifest);
if (!ok) { console.error(JSON.stringify(ajv.errors.slice(0, 15), null, 2)); process.exit(1); }
const fns = new Set(manifest.modules.function.map((f) => f.key));
const idx = require('../src/index.js');
for (const f of manifest.modules.function) {
  const [file, name] = f.handler.split('.');
  if (file !== 'index' || typeof idx[name] === 'undefined') { console.error('missing handler', f.handler); process.exit(1); }
}
for (const [mod, list] of Object.entries(manifest.modules)) for (const m of list) if (m.function && !fns.has(m.function) && mod !== 'function') { console.error('unknown function', m.function); process.exit(1); }
const actions = new Set(manifest.modules.action.map((a) => a.key));
for (const a of manifest.modules['rovo:agent'][0].actions) if (!actions.has(a)) { console.error('agent action missing', a); process.exit(1); }
console.log('manifest OK:', Object.keys(manifest.modules).length, 'module types,', fns.size, 'functions');
