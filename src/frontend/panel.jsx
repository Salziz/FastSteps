import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Stack, Inline, Heading, Text, Button, DynamicTable, Lozenge, SectionMessage, Spinner, useProductContext } from '@forge/react';
import { invoke } from '@forge/bridge';

const naira = (v) => (v == null ? '-' : `₦${Math.round(v).toLocaleString('en-NG')}`);
const VERDICT = { high: ['removed', 'Above market'], fair: ['default', 'Fair'], good: ['success', 'Below market'] };

const QuotePanel = () => {
  const ctx = useProductContext();
  const issueKey = ctx && ctx.extension && ctx.extension.issue && ctx.extension.issue.key;
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);

  const load = async () => { if (issueKey) setData(await invoke('issueView', { issueKey })); };
  useEffect(() => { load(); }, [issueKey]);

  const run = async (name, label) => {
    setBusy(label); setNote(null);
    try { const r = await invoke(name, { issueKey, supplierId: label.startsWith('approve:') ? label.slice(8) : undefined }); setNote({ ok: true, r }); } catch (e) { setNote({ ok: false, r: e.message }); }
    await load(); setBusy(null);
  };

  if (!data) return <Spinner label="Loading quotes" />;
  const { request, quotes, bestId, split, delivery } = data;

  if (!request) {
    return (
      <Stack space="space.150">
        <Text>This issue is not a purchase request yet. FastSteps can read the items from the summary and description.</Text>
        <Button appearance="primary" isDisabled={!!busy} onClick={() => run('makeRequest', 'make')}>Make this a purchase request</Button>
      </Stack>
    );
  }

  const itemRows = request.items.map((it, i) => ({ key: `i${i}`, cells: [{ key: 'n', content: it.name }, { key: 'q', content: `${it.quantity ?? '-'} ${it.unit || ''}` }, { key: 'c', content: it.category || '-' }] }));
  const quoteRows = quotes.map((q) => ({
    key: q.id,
    cells: [
      { key: 's', content: <Inline space="space.050"><Text>{q.supplierName}</Text>{q.id === bestId ? <Lozenge appearance="success">Best single supplier</Lozenge> : null}</Inline> },
      { key: 't', content: naira(q.total) },
      { key: 'c', content: `${q.covered}/${q.of}` },
      { key: 'd', content: q.deliveryDate || '-' },
      { key: 'v', content: <Inline space="space.050">{q.lines.filter((l) => l.verdict).map((l, i) => <Lozenge key={i} appearance={VERDICT[l.verdict][0]}>{`${l.name}: ${VERDICT[l.verdict][1]}`}</Lozenge>)}</Inline> },
      { key: 'a', content: request.status === 'collecting quotes' ? <Button spacing="compact" isDisabled={!!busy} onClick={() => run('approve', `approve:${q.id}`)}>Approve</Button> : (request.approved && request.approved.supplierId === q.supplierId ? <Lozenge appearance="success">Approved</Lozenge> : '') },
    ],
  }));

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance={request.status === 'delivered' ? 'success' : request.status === 'approved' ? 'inprogress' : 'new'}>{request.status}</Lozenge>
        <Text>{`${request.clientName} via ${request.channel}${request.neededBy ? `, needed by ${request.neededBy}` : ''}, ${request.city}`}</Text>
      </Inline>
      <DynamicTable head={{ cells: [{ key: 'n', content: 'Item' }, { key: 'q', content: 'Quantity' }, { key: 'c', content: 'Category' }] }} rows={itemRows} />
      <Heading size="small">{`Quotes (${quotes.length})`}</Heading>
      {quotes.length ? (
        <DynamicTable head={{ cells: [{ key: 's', content: 'Supplier' }, { key: 't', content: 'Total' }, { key: 'c', content: 'Items' }, { key: 'd', content: 'Delivery' }, { key: 'v', content: 'Market check' }, { key: 'a', content: '' }] }} rows={quoteRows} />
      ) : (
        <Text>{request.rfqSentTo && request.rfqSentTo.length ? `Waiting for replies from ${request.rfqSentTo.join(', ')}.` : 'No quotes yet. Send the request to your suppliers.'}</Text>
      )}
      {split && request.status === 'collecting quotes' ? (
        <SectionMessage appearance="discovery" title={`Split the order and save ${naira(split.saving)}`}>
          <Text>{`${split.lines.map((l) => `${l.item} from ${l.supplierName} at ${naira(l.unitPrice)}`).join('; ')}. Total ${naira(split.total)} versus ${naira(split.total + split.saving)} from ${split.versus} alone.`}</Text>
        </SectionMessage>
      ) : null}
      {delivery ? <Text>{delivery.delivered ? `Delivered ${delivery.deliveredOn} (${delivery.onTime ? 'on time' : 'late'}).` : `Delivery promised ${delivery.promisedDate || 'with no date'} by ${delivery.supplierName}.${delivery.chaseCount ? ` Chased ${delivery.chaseCount} time(s).` : ''}`}</Text> : null}
      <Inline space="space.100" shouldWrap>
        {request.status === 'collecting quotes' ? <Button appearance="primary" isDisabled={!!busy} onClick={() => run('sendRfq', 'rfq')}>Send request for quotes</Button> : null}
        {delivery && !delivery.delivered ? <Button isDisabled={!!busy} onClick={() => run('chase', 'chase')}>Chase supplier</Button> : null}
        {delivery && !delivery.delivered ? <Button isDisabled={!!busy} onClick={() => run('delivered', 'delivered')}>Mark delivered</Button> : null}
        <Button appearance="subtle" isDisabled={!!busy} onClick={load}>Refresh</Button>
      </Inline>
      {busy ? <Spinner size="small" label="Working" /> : null}
      {note ? <SectionMessage appearance={note.ok ? 'success' : 'error'}><Text>{note.ok ? 'Done.' : note.r}</Text></SectionMessage> : null}
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><Box padding="space.050"><QuotePanel /></Box></React.StrictMode>);
