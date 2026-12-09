// Cloudflare Email Worker for FastSteps Procurement Desk.
// 1. Inbound: Cloudflare Email Routing sends quotes@yourdomain to this worker, which forwards
//    the parsed email to the Forge web trigger.
// 2. Outbound (optional): POST /send {to, subject, text} with header X-FastSteps-Secret sends a reply.
//    Cloudflare can only send to addresses verified in Email Routing, which is enough for a demo.
//
// Secrets (wrangler secret put): FORGE_INBOUND_URL (the web trigger URL), INBOUND_SECRET.
// Vars: FROM_ADDRESS (for example quotes@yourdomain).
import PostalMime from 'postal-mime';
import { EmailMessage } from 'cloudflare:email';
import { createMimeMessage } from 'mimetext';

export default {
  async email(message, env) {
    const parsed = await PostalMime.parse(message.raw);
    const body = {
      from: message.from,
      fromName: parsed.from && parsed.from.name,
      subject: parsed.subject || '',
      text: parsed.text || (parsed.html || '').replace(/<[^>]+>/g, ' '),
      messageId: parsed.messageId,
      date: parsed.date,
    };
    const url = `${env.FORGE_INBOUND_URL}${env.FORGE_INBOUND_URL.includes('?') ? '&' : '?'}ch=email&key=${encodeURIComponent(env.INBOUND_SECRET)}`;
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) console.log('forward failed', res.status, await res.text());
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/send') return new Response('FastSteps email worker', { status: 200 });
    if (request.headers.get('X-FastSteps-Secret') !== env.INBOUND_SECRET) return new Response('unauthorised', { status: 401 });
    const { to, subject, text } = await request.json();
    const msg = createMimeMessage();
    msg.setSender({ name: 'FastSteps Procurement', addr: env.FROM_ADDRESS });
    msg.setRecipient(to);
    msg.setSubject(subject || 'FastSteps procurement');
    msg.addMessage({ contentType: 'text/plain', data: text || '' });
    await env.SEND_EMAIL.send(new EmailMessage(env.FROM_ADDRESS, to, msg.asRaw()));
    return Response.json({ ok: true });
  },
};
