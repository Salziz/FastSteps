'use strict';
// Turns a raw webhook body from Telegram, WhatsApp Cloud API or our email worker
// into one message shape. Pure: no network, so it is unit tested.
//
// Message: { id, channel, senderId, senderName, chatId, text, audio, subject, receivedAt }

function fromTelegram(update) {
  const m = update && (update.message || update.edited_message || update.channel_post);
  if (!m) return [];
  const from = m.from || {};
  const name = [from.first_name, from.last_name].filter(Boolean).join(' ') || from.username || (m.chat && m.chat.title) || 'Telegram user';
  const audio = m.voice || m.audio;
  return [{
    id: `tg-${m.chat && m.chat.id}-${m.message_id}`,
    channel: 'telegram',
    senderId: String(from.id || (m.chat && m.chat.id)),
    senderName: name,
    chatId: String(m.chat && m.chat.id),
    text: m.text || m.caption || '',
    audio: audio ? { kind: 'telegram', fileId: audio.file_id, mime: audio.mime_type || 'audio/ogg' } : null,
    document: m.document ? { kind: 'telegram', fileId: m.document.file_id, name: m.document.file_name } : null,
    receivedAt: new Date((m.date || Date.now() / 1000) * 1000).toISOString(),
  }];
}

function fromWhatsApp(body) {
  const out = [];
  for (const entry of (body && body.entry) || []) {
    for (const change of entry.changes || []) {
      const v = change.value || {};
      const names = {};
      for (const c of v.contacts || []) names[c.wa_id] = c.profile && c.profile.name;
      for (const m of v.messages || []) {
        const audio = m.type === 'audio' ? m.audio : null;
        const doc = m.type === 'document' ? m.document : null;
        out.push({
          id: `wa-${m.id}`,
          channel: 'whatsapp',
          senderId: String(m.from),
          senderName: names[m.from] || `+${m.from}`,
          chatId: String(m.from),
          text: (m.text && m.text.body) || (doc && doc.caption) || (m.image && m.image.caption) || '',
          audio: audio ? { kind: 'whatsapp', mediaId: audio.id, mime: audio.mime_type || 'audio/ogg' } : null,
          document: doc ? { kind: 'whatsapp', mediaId: doc.id, name: doc.filename } : null,
          receivedAt: new Date((Number(m.timestamp) || Date.now() / 1000) * 1000).toISOString(),
        });
      }
    }
  }
  return out;
}

function fromEmail(body) {
  if (!body || !body.from) return [];
  const addr = String(body.from).toLowerCase().match(/[^<\s]+@[^>\s]+/);
  const senderId = addr ? addr[0] : String(body.from).toLowerCase();
  return [{
    id: `em-${body.messageId || Date.now()}`,
    channel: 'email',
    senderId,
    senderName: body.fromName || senderId,
    chatId: senderId,
    subject: body.subject || '',
    text: [body.subject, body.text].filter(Boolean).join('\n\n').slice(0, 8000),
    audio: null,
    document: null,
    receivedAt: body.date ? new Date(body.date).toISOString() : new Date().toISOString(),
  }];
}

function normalize(channel, body) {
  if (channel === 'telegram') return fromTelegram(body);
  if (channel === 'whatsapp') return fromWhatsApp(body);
  if (channel === 'email') return fromEmail(body);
  if (channel === 'demo') {
    // Used by the "simulate a message" box on the Desk page.
    return [{
      id: `demo-${Date.now()}`,
      channel: body.channel || 'whatsapp',
      senderId: String(body.senderId || 'demo'),
      senderName: body.senderName || 'Demo sender',
      chatId: String(body.senderId || 'demo'),
      text: body.text || '',
      audio: null,
      document: null,
      receivedAt: new Date().toISOString(),
      simulated: true,
    }];
  }
  return [];
}

module.exports = { normalize, fromTelegram, fromWhatsApp, fromEmail };
