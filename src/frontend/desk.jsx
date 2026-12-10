import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Stack, Inline, Heading, Text, Button, DynamicTable, Lozenge, SectionMessage, Spinner, Tabs, TabList, Tab, TabPanel, Textfield, TextArea, Select, Label, Code } from '@forge/react';
import { invoke } from '@forge/bridge';

const naira = (v) => (v == null ? '-' : `₦${Math.round(v).toLocaleString('en-NG')}`);
const CATEGORIES = ['office supplies', 'cleaning and hygiene', 'food and catering', 'medical and lab', 'fuel and energy', 'packaging', 'IT and printing', 'spare parts and tools'];
const val = (e) => (e && e.target ? e.target.value : e);

const Desk = () => {
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const [sim, setSim] = useState({ channel: 'whatsapp', senderId: '2348012345678', senderName: 'Bola (client)', text: 'Good morning, we need 40 cartons of A4 paper, 20 packs of toilet tissue and 10 boxes of nitrile gloves by Monday. Delivery to our Wuse office.' });
  const [sup, setSup] = useState({ name: '', city: 'Abuja', whatsapp: '', telegram: '', email: '', categories: [] });
  const [cfg, setCfg] = useState(null);

  const load = async () => { const r = await invoke('desk'); setCfg((c) => c || r.config); setD(r); };
  useEffect(() => { load(); }, []);
  const act = async (name, payload, done) => {
    setBusy(true); setNote(null);
    try { const r = await invoke(name, payload); setNote({ ok: true, text: done(r) }); } catch (e) { setNote({ ok: false, text: e.message }); }
    await load(); setBusy(false);
  };
  if (!d || !cfg) return <Spinner label="Loading desk" />;

  const msgRows = d.messages.map((m, i) => ({ key: `m${i}`, cells: [
    { key: 't', content: String(m.receivedAt || '').slice(5, 16).replace('T', ' ') },
    { key: 'c', content: <Lozenge>{m.channel}{m.simulated ? ' (test)' : ''}</Lozenge> },
    { key: 'f', content: m.senderId && m.channel !== 'email' && m.senderId !== m.senderName ? `${m.senderName} (ID ${m.senderId})` : m.senderName },
    { key: 'x', content: String(m.transcript ? `🎤 ${m.transcript}` : m.text || '').slice(0, 140) },
    { key: 'a', content: m.analysis ? m.analysis.type.replace('_', ' ') : '-' },
    { key: 'r', content: <Lozenge appearance={m.status === 'error' ? 'removed' : m.status === 'done' ? 'success' : 'default'}>{m.error ? `error: ${m.error}` : m.result || m.status}</Lozenge> },
  ] }));
  const supRows = d.suppliers.map((s) => ({ key: s.id, cells: [
    { key: 'n', content: s.name }, { key: 'c', content: s.city }, { key: 'k', content: (s.categories || []).join(', ') },
    { key: 'r', content: [s.whatsapp && `WhatsApp ${s.whatsapp}`, s.telegram && `Telegram ${s.telegram}`, s.email].filter(Boolean).join(', ') },
    { key: 'x', content: <Button spacing="compact" appearance="subtle" onClick={() => act('deleteSupplier', { id: s.id }, () => 'Supplier removed')}>Remove</Button> },
  ] }));
  const priceRows = d.prices.map((p, i) => ({ key: `p${i}`, cells: [
    { key: 'i', content: p.item }, { key: 'u', content: p.unit || '-' }, { key: 'r', content: `${naira(p.low)} to ${naira(p.high)}` }, { key: 'm', content: naira(p.median) },
    { key: 'n', content: String(p.n) }, { key: 's', content: Object.entries(p.sources).map(([k, v]) => `${k} ${v}`).join(', ') }, { key: 'c', content: p.city },
  ] }));
  const ch = d.channels;
  const url = d.inboundUrl;

  return (
    <Stack space="space.200">
      <Heading size="large">{`${d.config.agencyName} Procurement Desk`}</Heading>
      <Text>Every supplier and client message from WhatsApp, Telegram and email lands here. The AI reads it, creates purchase requests in Jira, records quotes and checks them against the market.</Text>
      {note ? <SectionMessage appearance={note.ok ? 'success' : 'error'}><Text>{note.text}</Text></SectionMessage> : null}
      <Tabs id="desk-tabs">
        <TabList>
          <Tab>Inbox</Tab>
          <Tab>Try it</Tab>
          <Tab>Suppliers</Tab>
          <Tab>Market prices</Tab>
          <Tab>Setup</Tab>
        </TabList>
        <TabPanel>
          <Box paddingBlock="space.200">
            {d.messages.length ? <DynamicTable head={{ cells: ['When', 'Channel', 'From', 'Message', 'Read as', 'Result'].map((c, i) => ({ key: `h${i}`, content: c })) }} rows={msgRows} rowsPerPage={15} /> : <Text>No messages yet. Use the "Try it" tab, or connect a channel on Setup.</Text>}
            <Button appearance="subtle" onClick={load}>Refresh</Button>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.200">
            <Stack space="space.150">
              <Text>Send a test message through the same pipeline as a real WhatsApp, Telegram or email message. To act as a seeded supplier, use its number: Wuse Office Mart is WhatsApp 2348000000001, CleanPro Hygiene is Telegram 900000002.</Text>
              <Label labelFor="sim-ch">Channel</Label>
              <Select inputId="sim-ch" value={{ label: sim.channel, value: sim.channel }} options={['whatsapp', 'telegram', 'email'].map((c) => ({ label: c, value: c }))} onChange={(o) => setSim({ ...sim, channel: o.value })} />
              <Label labelFor="sim-id">Sender number, chat ID or email</Label>
              <Textfield id="sim-id" value={sim.senderId} onChange={(e) => setSim({ ...sim, senderId: val(e) })} />
              <Label labelFor="sim-name">Sender name</Label>
              <Textfield id="sim-name" value={sim.senderName} onChange={(e) => setSim({ ...sim, senderName: val(e) })} />
              <Label labelFor="sim-text">Message</Label>
              <TextArea id="sim-text" value={sim.text} onChange={(e) => setSim({ ...sim, text: val(e) })} />
              <Inline space="space.100" shouldWrap>
                <Button appearance="primary" isDisabled={busy} onClick={() => act('simulate', sim, (r) => `${r.analysis ? `Read as ${r.analysis.type.replace('_', ' ')} (${r.analysis.engine}). ${r.analysis.aiError ? `AI error: ${r.analysis.aiError}. ` : ''}` : ''}${r.result || r.error || ''}`)}>Send test message</Button>
                <Button isDisabled={busy} onClick={() => setSim({ channel: 'whatsapp', senderId: '2348000000001', senderName: 'Wuse Office Mart', text: 'Good afternoon. A4 paper 9,600 per carton, tissue 4,400 per pack, gloves 7,900 per box. We can deliver Friday.' })}>Example supplier quote</Button>
                <Button isDisabled={busy} onClick={() => setSim({ channel: 'telegram', senderId: '900000002', senderName: 'CleanPro Hygiene', text: 'Tissue 4,300/pack, nitrile gloves 6,400/box. Delivery tomorrow.' })}>Second quote</Button>
              </Inline>
              {busy ? <Spinner size="small" label="Reading message" /> : null}
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.200">
            <Stack space="space.150">
              {d.suppliers.length ? <DynamicTable head={{ cells: ['Supplier', 'City', 'Categories', 'Reach by', ''].map((c, i) => ({ key: `h${i}`, content: c })) }} rows={supRows} /> : <Text>No suppliers yet.</Text>}
              <Heading size="small">Add a supplier</Heading>
              <Label labelFor="s-name">Name</Label>
              <Textfield id="s-name" value={sup.name} onChange={(e) => setSup({ ...sup, name: val(e) })} />
              <Label labelFor="s-city">City</Label>
              <Textfield id="s-city" value={sup.city} onChange={(e) => setSup({ ...sup, city: val(e) })} />
              <Label labelFor="s-wa">WhatsApp number (international, digits only)</Label>
              <Textfield id="s-wa" value={sup.whatsapp} onChange={(e) => setSup({ ...sup, whatsapp: val(e) })} />
              <Label labelFor="s-tg">Telegram chat ID</Label>
              <Textfield id="s-tg" value={sup.telegram} onChange={(e) => setSup({ ...sup, telegram: val(e) })} />
              <Label labelFor="s-em">Email</Label>
              <Textfield id="s-em" value={sup.email} onChange={(e) => setSup({ ...sup, email: val(e) })} />
              <Label labelFor="s-cat">Categories</Label>
              <Select inputId="s-cat" isMulti options={CATEGORIES.map((c) => ({ label: c, value: c }))} value={sup.categories.map((c) => ({ label: c, value: c }))} onChange={(os) => setSup({ ...sup, categories: (os || []).map((o) => o.value) })} />
              <Button appearance="primary" isDisabled={busy || !sup.name} onClick={() => act('saveSupplier', sup, (r) => `Saved ${r.name}`)}>Save supplier</Button>
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.200">
            <Stack space="space.150">
              <Text>{`Usual price ranges in ${d.config.city}, from the last 60 days of supplier quotes (network), market runner reports (runner) and seeded sample data (sample).`}</Text>
              {d.prices.length ? <DynamicTable head={{ cells: ['Item', 'Unit', 'Usual range', 'Median', 'Prices', 'Sources', 'City'].map((c, i) => ({ key: `h${i}`, content: c })) }} rows={priceRows} rowsPerPage={20} /> : <Text>No prices yet. Load the demo data on Setup.</Text>}
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.200">
            <Stack space="space.150">
              <Heading size="small">Channels</Heading>
              <Inline space="space.100" shouldWrap>
                <Lozenge appearance={ch.ai ? 'success' : 'moved'}>{ch.ai ? 'AI on' : 'AI off: rule parser'}</Lozenge>
                <Lozenge appearance={ch.whatsapp ? 'success' : 'default'}>WhatsApp</Lozenge>
                <Lozenge appearance={ch.telegram ? 'success' : 'default'}>Telegram</Lozenge>
                <Lozenge appearance={ch.email ? 'success' : 'default'}>Email replies</Lozenge>
                <Lozenge appearance={ch.secret ? 'success' : 'removed'}>{ch.secret ? 'Webhook secret set' : 'No webhook secret'}</Lozenge>
              </Inline>
              <Text>Inbound address (add ?ch=whatsapp, ?ch=telegram or ?ch=email, and &key=your secret):</Text>
              <Code>{url || 'not available'}</Code>
              <Heading size="small">Settings</Heading>
              <Label labelFor="c-agency">Agency name</Label>
              <Textfield id="c-agency" value={cfg.agencyName} onChange={(e) => setCfg({ ...cfg, agencyName: val(e) })} />
              <Label labelFor="c-proj">Jira project key for purchase requests</Label>
              <Textfield id="c-proj" value={cfg.projectKey} onChange={(e) => setCfg({ ...cfg, projectKey: val(e) })} />
              <Label labelFor="c-type">Issue type</Label>
              <Textfield id="c-type" value={cfg.issueType} onChange={(e) => setCfg({ ...cfg, issueType: val(e) })} />
              <Label labelFor="c-space">Confluence space key for supplier pages and the price brief</Label>
              <Textfield id="c-space" value={cfg.spaceKey} onChange={(e) => setCfg({ ...cfg, spaceKey: val(e) })} />
              <Label labelFor="c-city">Default city</Label>
              <Textfield id="c-city" value={cfg.city} onChange={(e) => setCfg({ ...cfg, city: val(e) })} />
              <Inline space="space.100" shouldWrap>
                <Button appearance="primary" isDisabled={busy} onClick={() => act('saveConfig', { agencyName: cfg.agencyName, projectKey: cfg.projectKey, issueType: cfg.issueType, spaceKey: cfg.spaceKey, city: cfg.city }, () => 'Settings saved')}>Save settings</Button>
                <Button isDisabled={busy} onClick={() => act('seedDemo', {}, (r) => `Loaded ${r.prices} sample prices and ${r.suppliers} demo suppliers`)}>Load demo data</Button>
                <Button isDisabled={busy || !cfg.spaceKey} onClick={() => act('publish', {}, (r) => `Published ${r.pages} Confluence page(s)`)}>Publish to Confluence now</Button>
                <Button appearance="subtle" isDisabled={busy} onClick={() => act('resetActivity', {}, (r) => `Cleared ${r.removed} test records. Old Jira issues are untouched; delete them in Jira if you like.`)}>Clear test activity</Button>
              </Inline>
            </Stack>
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><Desk /></React.StrictMode>);
