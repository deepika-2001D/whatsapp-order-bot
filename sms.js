import twilio from 'twilio';
import { db } from './db.js';

// Trial account: Twilio's templates only (no custom text)
const TEMPLATE = {
  confirmed: 'sms_order_confirmation',
  outForDelivery: 'sms_delivery_updates'
};

// Upgraded account: your own text
const TEXT = {
  confirmed: o => `Book House: Your order #${o.orderId} is confirmed. Book: ${o.product} x ${o.qty}. We will send it to you soon. Thank you!`,
  outForDelivery: o => `Book House: Your order #${o.orderId} is out for delivery.`
};

// The transaction "claims" the SMS before sending, so the same SMS never goes twice.
// Only a failed SMS can be claimed again.
export async function sendOnce(orderId, event) {
  const ref = db.collection('orders').doc(orderId);
  const order = await db.runTransaction(async t => {
    const data = (await t.get(ref)).data();
    const state = data?.sms?.[event];
    if (!data || state === 'sending' || state === 'sent') return null;
    t.update(ref, { [`sms.${event}`]: 'sending' });
    return data;
  });
  if (!order) return console.log(`SMS skipped (already handled): ${orderId} ${event}`);

  try {
    const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
    const to = order.phone; // the number the customer typed in the chat
    if (!to) throw new Error('No phone number for this customer');
    const body = process.env.TWILIO_UPGRADED === 'true' ? TEXT[event](order) : TEMPLATE[event];
    await client.messages.create({ from: process.env.TWILIO_FROM, to, body });
  } catch (e) {
    await ref.update({ [`sms.${event}`]: 'failed', smsError: e.message });
    return console.error(`SMS failed: ${orderId} ${event}: ${e.message}`);
  }
  // if this save fails, the state stays 'sending', so it is never sent twice
  await ref.update({ [`sms.${event}`]: 'sent' });
  console.log(`SMS accepted by Twilio: ${orderId} ${event}`);
}