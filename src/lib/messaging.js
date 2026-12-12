'use strict';
// Sends messages back out to suppliers and clients, and downloads voice notes.
const api = require('@forge/api');

const WA = 'https://graph.facebook.com/v21.0';

async function send(channel, chatId, text) {
  try {
    if (channel === 'telegram' && process.env.TELEGRAM_BOT_TOKEN) {
      const res = await api.fetch(`https://api.telegram.org/bot${String(process.env.TELEGRAM_BOT_TOKEN).trim()}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chatId, text }),
      });
      if (!res.ok) {
        const why = await res.text().catch(() => '');
        console.error('telegram send failed', res.status, why.slice(0, 300));
        return { ok: false, channel, status: res.status, error: `Telegram ${res.status}: ${why.slice(0, 120)}` };
      }
      return { ok: true, channel };
    }
    if (channel === 'whatsapp' && process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID) {
      const res = await api.fetch(`${WA}/${String(process.env.WHATSAPP_PHONE_ID).replace(/\D/g, "")}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${String(process.env.WHATSAPP_TOKEN).trim()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: chatId, type: 'text', text: { body: text } }),
      });
      if (!res.ok) {
        const why = await res.text().catch(() => '');
        console.error('whatsapp send failed', res.status, why.slice(0, 300));
        return { ok: false, channel, status: res.status, error: `WhatsApp ${res.status}: ${why.slice(0, 120)}` };
      }
      return { ok: true, channel, status: res.status };
    }
    if (channel === 'email' && process.env.EMAIL_SEND_URL) {
      const res = await api.fetch(process.env.EMAIL_SEND_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FastSteps-Secret': process.env.INBOUND_SECRET || '' },
        body: JSON.stringify({ to: chatId, subject: 'FastSteps procurement', text }),
      });
      return { ok: res.ok, channel };
    }
  } catch (e) {
    console.error('send failed', channel, e.message);
    return { ok: false, channel, error: e.message };
  }
  console.warn('send skipped, channel not configured:', channel);
  return { ok: false, channel, skipped: 'channel not configured' };
}

// Returns a Buffer with the audio of a voice note, or null.
async function downloadAudio(audio) {
  if (!audio) return null;
  if (audio.kind === 'telegram' && process.env.TELEGRAM_BOT_TOKEN) {
    const tok = String(process.env.TELEGRAM_BOT_TOKEN).trim();
    const meta = await (await api.fetch(`https://api.telegram.org/bot${tok}/getFile?file_id=${encodeURIComponent(audio.fileId)}`)).json();
    if (!meta.ok) return null;
    const res = await api.fetch(`https://api.telegram.org/file/bot${tok}/${meta.result.file_path}`);
    return Buffer.from(await res.arrayBuffer());
  }
  if (audio.kind === 'whatsapp' && process.env.WHATSAPP_TOKEN) {
    const auth = { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` };
    const meta = await (await api.fetch(`${WA}/${audio.mediaId}`, { headers: auth })).json();
    if (!meta.url) return null;
    const res = await api.fetch(meta.url, { headers: auth });
    return Buffer.from(await res.arrayBuffer());
  }
  return null;
}

module.exports = { send, downloadAudio };
