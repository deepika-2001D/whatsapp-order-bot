import pino from 'pino';
import makeWASocket, { useMultiFileAuthState, fetchLatestBaileysVersion, DisconnectReason } from '@whiskeysockets/baileys';
import qrcode from 'qrcode-terminal';
import { handle } from './bot.js';
import { startAdmin } from './admin.js';

// load .env, so plain "npm start" works
try { process.loadEnvFile(); } catch (e) { console.log('.env not loaded:', e.message); }

const queues = new Map(); // one message at a time per customer
let liveSock = null;      // set only while WhatsApp is connected

async function connect() {
  const { state, saveCreds } = await useMultiFileAuthState('auth');
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({ version, auth: state, logger: pino({ level: 'silent' }) });
  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr) qrcode.generate(qr, { small: true });
    if (connection === 'open') { liveSock = sock; console.log('Book shop bot is live'); }
    if (connection === 'close') {
      liveSock = null;
      if (lastDisconnect?.error?.output?.statusCode === DisconnectReason.loggedOut)
        console.log('Logged out. Delete the auth folder and restart.');
      else setTimeout(connect, 5000);
    }
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      const jid = msg.key.remoteJid;
      if (msg.key.fromMe || !/@(s\.whatsapp\.net|lid)$/.test(jid || '')) continue;
      const text = msg.message?.conversation || msg.message?.extendedTextMessage?.text;
      if (!text) continue;

      // @lid chats hide the number; Baileys 7 gives it in remoteJidAlt
      const pn = [jid, msg.key.remoteJidAlt].find(j => j?.endsWith('@s.whatsapp.net'));
      const phone = pn ? '+' + pn.split(/[:@]/)[0] : null;
      const allowed = (process.env.ALLOW_FROM || '').replace(/\s/g, '').split(',');
      if (!allowed.includes(phone)) continue; // reply only to test phones
      const reply = t => sock.sendMessage(jid, { text: t });

      const task = (queues.get(jid) || Promise.resolve())
        .then(() => handle(jid, phone, text, reply))
        .catch(e => console.error('Message error:', e.message));
      queues.set(jid, task);
    }
  });
}

startAdmin(() => liveSock);
connect();