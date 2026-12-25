import { db } from './db.js';
import { sendOnce } from './sms.js';

// Names match the admin page. Change the prices to your own.
const BOOKS = [
  ['Rich Dad Poor Dad', 299],
  ['The Pursuit of Happyness', 450],
  ['The 3 Mistakes of My Life', 199],
  ['The Psychology of Money', 350],
  ['Atomic Habits', 250]
];

const menu = () => '✨📚 𝓑𝓸𝓸𝓴 𝓗𝓸𝓾𝓼𝓮 📚✨\n\n' +
  '🙏 *Thank you for choosing us!*\n📖 _Every great story begins with a single page._\n\n' +
  '*Our books*\n' +
  BOOKS.map(([name, price], i) => `${i + 1}. ${name} - ₹${price}`).join('\n') +
  '\n\nReply with a number to choose. Type *cancel* to stop.';

// next free ID: ORD001, ORD002... The transaction stops two orders getting the same one.
const saveOrder = order => db.runTransaction(async t => {
  const counter = db.collection('meta').doc('bookOrders');
  let n = (await t.get(counter)).data()?.last || 0;
  let orderId, ref;
  do {
    orderId = 'ORD' + String(++n).padStart(3, '0');
    ref = db.collection('orders').doc(orderId);
  } while ((await t.get(ref)).data()); // never overwrite an old order
  t.set(counter, { last: n });
  t.set(ref, { orderId, ...order });
  return orderId;
});

// the question to repeat when a customer comes back
const ask = s => ({
  book: menu(),
  qty: `🌟 You’ve chosen *${s.product}*. It’s a great book, excellent choice! 👏\n\nHow many copies would you like? (1 to 10)`,
  name: '👤 Please send your full name.',
  address: '🏠 Please send your house number, street, area and city.',
  pin: '📮 Please send your 6-digit PIN code.',
  mobile: '📱 Please send your 10-digit mobile number for SMS updates.',
  confirm: `🧾 *Your order*\n📚 ${s.product} x ${s.qty}\n💰 ₹${s.total}\n👤 ${s.name}\n🏠 ${s.address} - ${s.pin}\n📱 ${s.mobile}\n\nType *yes* to confirm or *cancel* to stop.`
}[s.step]);

export async function handle(jid, phone, text, reply) {
  const msg = text.trim();
  const low = msg.toLowerCase();

  // customer sends an order ID to see that order
  if (/^#?(ORD\d+|\d{13})$/i.test(msg)) {
    const id = msg.replace('#', '').toUpperCase();
    const o = (await db.collection('orders').doc(id).get()).data();
    // customers can see only their own orders
    if (!o || o.customerId !== jid) return reply('Order not found.');
    return reply(`🧾 Order ID: *#${o.orderId}*\n📚 ${o.product} x ${o.qty}\n💰 ₹${o.total}\n📦 Status: ${String(o.status).replaceAll('_', ' ')}`);
  }

  // saved in Firestore, so a restart does not lose it
  const session = db.collection('sessions').doc(jid);
  const s = (await session.get()).data();
  const next = async step => {
    s.step = step;
    await session.set(s);
    return reply(ask(s));
  };

  if (low === 'cancel') {
    await session.delete();
    return reply('Order cancelled. Type *hi* to start again.');
  }

  if (!s || low === 'menu') {
    await session.set({ step: 'book' });
    return reply(menu());
  }

  if (['hi', 'hello'].includes(low)) {
    return reply(`👋 Welcome back! Let's continue. Type *menu* to start over.\n\n${ask(s)}`);
  }

  if (s.step === 'book') {
    const book = BOOKS[Number(msg) - 1];
    if (!book) return reply(`Please reply with a number from 1 to ${BOOKS.length}.`);
    [s.product, s.price] = book;
    return next('qty');
  }

  if (s.step === 'qty') {
    const qty = Number(msg);
    if (!Number.isInteger(qty) || qty < 1 || qty > 10) return reply('Please enter a number from 1 to 10.');
    s.qty = qty;
    s.total = qty * s.price;
    return next('name');
  }

  if (s.step === 'name') {
    if (!/^[\p{L}\p{M} .'-]{2,50}$/u.test(msg)) return reply('Please send your name using letters only.');
    s.name = msg;
    return next('address');
  }

  if (s.step === 'address') {
    if (msg.length < 10) return reply('Please send the full address, with street, area and city.');
    s.address = msg.slice(0, 300);
    return next('pin');
  }

  if (s.step === 'pin') {
    const pin = msg.replace(/\s/g, '');
    if (!/^[1-9]\d{5}$/.test(pin)) return reply('Please send a valid 6-digit PIN code.');
    s.pin = pin;
    return next('mobile');
  }

  if (s.step === 'mobile') {
    const num = msg.replace(/[\s-]/g, '').replace(/^(\+91|91(?=\d{10}$)|0)/, '');
    if (!/^[6-9]\d{9}$/.test(num)) return reply('Please send a valid 10-digit mobile number.');
    s.mobile = '+91' + num;
    return next('confirm');
  }

  if (s.step !== 'confirm' || low !== 'yes') return reply('Type *yes* to confirm or *cancel* to stop.');

  const orderId = await saveOrder({
    customerId: jid, phone: s.mobile, whatsappPhone: phone,
    product: s.product, qty: s.qty, total: s.total, name: s.name, address: s.address, pin: s.pin,
    status: 'confirmed', createdAt: Date.now()
  });
  await session.delete();
  await reply(`🎉 *Order Confirmed!*\n\n🧾 Order ID: *#${orderId}*\n📚 ${s.product} x ${s.qty}\n💰 ₹${s.total}\n\n💜 *Thank you, ${s.name}!*\nWe truly appreciate you choosing Book House. You’ve picked a wonderful read, and we hope you enjoy every page.\n\nHappy reading! 📖`);
  // stops the admin page sending the confirmation again
  await db.collection('orders').doc(orderId).update({ 'wa.confirmed': 'sent' });
  await sendOnce(orderId, 'confirmed'); // SMS
}