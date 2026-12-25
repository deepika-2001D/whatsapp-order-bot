
import express from 'express';
import { randomUUID } from 'crypto';
import { db } from './db.js';
import { sendOnce } from './sms.js';

const esc = v => String(v ?? '').replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const badge = v => {
  const colors = { sent: 'green', failed: 'red' };
  return `<span class="badge ${colors[v] || 'grey'}">${esc(v || 'not sent')}</span>`;
};

// WhatsApp messages
const details = o => `🧾 Order ID: *#${o.orderId}*\n📚 Book: ${o.product} x ${o.qty}` + (o.total ? `\n💰 Total: ₹${o.total}` : '');
const track = n => ['Confirmed', 'Out for delivery', 'Delivered'].map((s, i) => `${i < n ? '✅' : '⬜'} ${s}`).join('\n');
const card = (title, o, note, step) => `${title}\n\n${details(o)}\n\n${track(step)}\n\n${note}`;
const MESSAGES = {
  confirmed: ['Order confirmed', o => card('🎉 *Order Confirmed!*', o, 'Thank you for ordering from Book House. We will update you when your books are on the way.', 1)],
  out: ['Out for delivery', o => card('🚚 *Out for Delivery*', o, 'Your books are on the way. Please keep your phone reachable.', 2)],
  soon: ['Reaching soon', o => card('⏰ *Arriving Soon!*', o, 'Our delivery partner is close to you. Please be ready to receive your books.', 2)],
  arrived: ['Arrived', o => card('📍 *Your Books Have Arrived*', o, 'Our delivery partner is at your location. Please collect your books.', 2)],
  delivered: ['Delivered (done)', o => card('✅ *Delivered Successfully*', o, 'Happy reading! 📖 Type *hi* to order again.', 3)]
};

const actions = o => {
  const id = esc(o.orderId);
  const options = Object.entries(MESSAGES).map(([k, [label]]) => `<option value="${k}">${label}</option>`).join('');
  return `<form class="actions" method="post" action="/notify/${id}">
      <select name="type" required><option value="">Select message…</option>${options}</select><button>Send</button></form>
    <form class="actions" method="post" action="/message/${id}">
      <input name="text" maxlength="500" required placeholder="Type your own message"><button class="done-btn">Send</button></form>`;
};

const PRODUCTS = ['Rich Dad Poor Dad', 'The Pursuit of Happyness', 'The 3 Mistakes of My Life', 'The Psychology of Money', 'Atomic Habits'];
const COLORS = ['#9a3412', '#be185d', '#047857', '#d97706', '#0369a1'];
const money = n => '₹' + n.toLocaleString('en-IN');
const total = list => list.reduce((sum, o) => sum + (o.total || 0), 0);
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const pickPeriod = (orders, query) => {
  const period = ['today', 'month', 'date'].includes(query.period) ? query.period : 'today';
  let day = new Date();
  if (period !== 'today' && /^\d{4}-\d{2}-\d{2}$/.test(query.date || '')) {
    const [y, m, d] = query.date.split('-').map(Number);
    day = new Date(y, m - 1, d);
  }
  const size = period === 'month' ? 7 : 10;
  const list = orders.filter(o => ymd(new Date(o.createdAt)).slice(0, size) === ymd(day).slice(0, size));
  const title = day.toLocaleDateString('en-IN', period === 'month'
    ? { month: 'long', year: 'numeric' } : { day: 'numeric', month: 'long', year: 'numeric' });
  return { period, day, list, title };
};

const filterBar = (view, { period, day, list, title }) => {
  const option = (v, label) => `<option value="${v}" ${period === v ? 'selected' : ''}>${label}</option>`;
  const calendar = period === 'date'
    ? `<input type="date" name="date" value="${ymd(day)}" max="${ymd(new Date())}" onchange="this.form.submit()">` : '';
  return `<form class="card filter" method="get" action="/"><input type="hidden" name="page" value="${view}">
    <select name="period" onchange="this.form.submit()">${option('today', "Today's sales")}${option('month', 'Monthly sales')}${option('date', 'Selected date')}</select>${calendar}</form>
  <h2>${title}: ${money(total(list))} <small>(${list.length} orders)</small></h2>`;
};

const salesPage = picked => {
  const { period, day, list } = picked;
  const byMonth = period === 'month';
  const count = byMonth ? new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate() : 8;
  const hours = ['12am', '3am', '6am', '9am', '12pm', '3pm', '6pm', '9pm'];
  const sales = Array.from({ length: count }, (_, i) => total(list.filter(o => {
    const d = new Date(o.createdAt);
    return byMonth ? d.getDate() === i + 1 : Math.floor(d.getHours() / 3) === i;
  })));
  const top = Math.max(1, ...sales);
  const columns = sales.map((v, i) => `<div class="col" title="${money(v)}"><b>${v ? money(v) : ''}</b>
    <i style="height:${v / top * 220}px"></i><span>${byMonth ? i + 1 : hours[i]}</span></div>`).join('');
  return `${filterBar('sales', picked)}<div class="card chart"><h3>📈 Sales by ${byMonth ? 'day' : 'time'}</h3>
    <div class="cols ${byMonth ? 'many' : ''}">${columns}</div></div>`;
};

const productsPage = picked => {
  const { list } = picked;
  const all = total(list);
  const names = [...new Set([...PRODUCTS, ...list.map(o => o.product)])];
  const rows = names.map((name, i) => {
    const mine = list.filter(o => o.product === name);
    const sales = total(mine);
    return { name, color: COLORS[i % COLORS.length], orders: mine.length,
      qty: mine.reduce((s, o) => s + Number(o.qty), 0), sales, share: all ? sales / all * 100 : 0 };
  });
  let at = 0;
  const slices = rows.map(r => `${r.color} ${at}% ${at += r.share}%`).join(', ');
  return `${filterBar('products', picked)}
    <div class="card chart ratio"><div class="pie" style="background:${all ? `conic-gradient(${slices})` : '#e5e7eb'}"></div>
      <ul>${rows.map(r => `<li><i style="background:${r.color}"></i>${esc(r.name)}: <b>${r.share.toFixed(1)}%</b></li>`).join('')}</ul></div>
    <div class="products">${rows.map(r => `<div class="card product" style="border-left:6px solid ${r.color}">
      <h3>${esc(r.name)}</h3><strong>${money(r.sales)}</strong><span>${r.qty} sold, ${r.orders} orders, ${r.share.toFixed(1)}% of sales</span></div>`).join('')}</div>`;
};

// Home: one simple row for each order

const orderCard = o => {
  const status = { confirmed: 'New', out_for_delivery: 'On the way', delivered: 'Delivered' }[o.status] || o.status;
  return `<article class="card order" data-status="${esc(o.status)}" data-find="${esc(`${o.orderId} ${o.product}`.toLowerCase())}">
    <div><b>#${esc(o.orderId)}</b><br>${esc(o.product)} x ${esc(o.qty)}, ${money(o.total || 0)}${o.name ? `<br><small>${esc(o.name)}, ${esc(o.phone)}<br>${esc(o.address)} - ${esc(o.pin)}</small>` : ''}</div>
    <div><b>${esc(status)}</b><div class="sms">SMS confirmed: ${badge(o.sms?.confirmed)}<br>SMS delivery: ${badge(o.sms?.outForDelivery)}</div></div>
    <div>${actions(o)}</div>
  </article>`;
};

const homePage = orders => {
  const count = s => orders.filter(o => o.status === s).length;
  const tile = (s, label, n) => `<button type="button" data-show="${s}" class="${s === 'all' ? 'on' : ''}">${label} (${n})</button>`;
  const items = s => orders.filter(o => o.status === s).reduce((sum, o) => sum + Number(o.qty), 0);
  return `<div class="summary">
      <div class="card">Out for delivery<b>${items('out_for_delivery')} books</b></div>
      <div class="card">Done (delivered)<b>${items('delivered')} books</b></div>
    </div>
    <div class="tiles">${tile('all', 'All', orders.length)}${tile('confirmed', 'New', count('confirmed'))}${tile('out_for_delivery', 'On the way', count('out_for_delivery'))}${tile('delivered', 'Delivered', count('delivered'))}</div>
    <input id="search" placeholder="Search order ID or book">
    <div>${orders.map(orderCard).join('') || '<p class="empty">No book orders yet</p>'}</div>
    <script>
      let show = 'all';
      const search = document.getElementById('search');
      const filter = () => document.querySelectorAll('.order').forEach(c => {
        c.hidden = !((show === 'all' || c.dataset.status === show)
          && c.dataset.find.includes(search.value.trim().toLowerCase().replace('#', '')));
      });
      search.addEventListener('input', filter);
      document.querySelectorAll('[data-show]').forEach(b => b.addEventListener('click', () => {
        document.querySelector('.tiles .on').classList.remove('on');
        b.classList.add('on');
        show = b.dataset.show;
        filter();
      }));
    </script>`;
};

const CSS = `
  * { box-sizing: border-box; }
  body { margin: 0; padding-left: 210px; font-family: system-ui, Segoe UI, sans-serif; background: #faf6ef; color: #2b2118; }
  aside { position: fixed; top: 0; bottom: 0; left: 0; width: 210px; background: #3b1f14; padding: 14px; }
  aside h2 { color: #fff; font-size: 20px; margin: 6px 8px 22px; }
  aside a { display: block; color: #f3dcc4; text-decoration: none; padding: 12px; border-radius: 8px; margin-bottom: 6px; }
  aside a:hover, aside a.on { background: #7c2d12; color: #fff; }
  header { background: #7c2d12; color: #fff; padding: 14px 24px; display: flex; justify-content: space-between; align-items: center; }
  h1, h2 { font-family: Georgia, serif; }
  h1 { margin: 0; font-size: 22px; } form { margin: 0; }
  main { max-width: 1300px; margin: 20px auto; padding: 0 16px; }
  .card { background: #fff; border-radius: 12px; border: 1px solid #eadfce; }
  button { background: #7c2d12; color: #fff; border: 0; border-radius: 8px; padding: 9px 14px; cursor: pointer; }
  select, input { padding: 8px; border: 1px solid #dccdb8; border-radius: 8px; background: #fff; }
  .summary { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
  .summary div { flex: 1; min-width: 200px; padding: 14px 18px; }
  .summary b { display: block; font-size: 24px; margin-top: 4px; }
  .tiles { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
  .tiles button { background: #fff; color: #2b2118; border: 1px solid #dccdb8; }
  .tiles button.on { background: #7c2d12; color: #fff; }
  #search { width: 100%; margin-bottom: 14px; }
  .order { display: grid; grid-template-columns: 1fr 1fr 2fr; gap: 16px; align-items: center; padding: 12px 16px; margin-bottom: 8px; }
  .order[hidden] { display: none; }
  .sms { font-size: 12px; line-height: 2; }
  .badge { padding: 2px 8px; border-radius: 20px; font-weight: 600; }
  .green { background: #dcfce7; color: #166534; } .red { background: #fee2e2; color: #991b1b; } .grey { background: #eceef2; color: #555a68; }
  .actions { display: flex; gap: 8px; margin: 6px 0; } .actions select, .actions input { flex: 1; min-width: 0; }
  .done-btn { background: #15803d; }
  .empty { text-align: center; padding: 40px; }
  .notice { background: #fff; border-left: 4px solid #7c2d12; padding: 12px 16px; border-radius: 8px; }
  .filter { display: flex; gap: 10px; padding: 14px; flex-wrap: wrap; }
  .chart { padding: 6px 18px 16px; margin-bottom: 16px; overflow-x: auto; }
  .cols { display: flex; align-items: flex-end; gap: 10px; height: 270px; } .cols.many { gap: 3px; min-width: 700px; }
  .col { flex: 1; text-align: center; font-size: 12px; } .col b, .col span { display: block; } .many b { font-size: 9px; }
  .col i { display: block; margin: 4px auto; width: 60%; min-height: 3px; border-radius: 6px 6px 0 0; background: #9a3412; }
  .ratio { display: flex; gap: 40px; align-items: center; justify-content: center; padding: 20px; flex-wrap: wrap; }
  .pie { width: 190px; height: 190px; border-radius: 50%; }
  .ratio ul { list-style: none; padding: 0; line-height: 2; }
  .ratio li i { display: inline-block; width: 12px; height: 12px; margin-right: 8px; }
  .product { display: flex; gap: 20px; align-items: center; flex-wrap: wrap; padding: 0 18px; margin-bottom: 10px; }
  .product h3 { min-width: 140px; } .product strong { font-size: 22px; min-width: 100px; }
  @media (max-width: 1000px) { .order { grid-template-columns: 1fr; } }
  @media (max-width: 800px) { body { padding-left: 0; } aside { position: static; width: auto; } aside h2 { display: none; } aside a { display: inline-block; } }`;

const loginPage = error => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Book House Login</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: system-ui, Segoe UI, sans-serif; background: linear-gradient(135deg, #7c2d12, #b45309); }
  form { background: #fff; padding: 32px; border-radius: 16px; width: 300px; text-align: center; }
  input, button { width: 100%; box-sizing: border-box; padding: 12px; border-radius: 8px; margin-top: 12px; }
  input { border: 1px solid #dccdb8; } button { border: 0; background: #7c2d12; color: #fff; } p { color: #b91c1c; }
</style></head><body><form method="post" action="/login"><h2>📖 Book House Login</h2>
  <input type="password" name="password" placeholder="Enter password" required autofocus><button>Login</button>
  ${error ? '<p>Wrong password</p>' : ''}</form></body></html>`;

const page = (view, content, notice) => {
  const link = (name, label) => `<a href="/?page=${name}" class="${view === name ? 'on' : ''}">${label}</a>`;
  const titles = { home: '🏠 Home', sales: '📈 Sales', products: '📚 Book Details' };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Book House Admin</title><style>${CSS}</style></head><body>
<aside><h2>📖 Book House</h2>${link('home', '🏠 Home')}${link('sales', '📈 Sales')}${link('products', '📚 Book Details')}</aside>
<header><h1>${titles[view]}</h1><form method="post" action="/logout"><button>Logout</button></form></header>
<main>${notice ? `<p class="notice">${esc(notice)}</p>` : ''}${content}</main></body></html>`;
};

export function startAdmin(getSock) {
  const app = express();
  // block forms posted from other websites
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (req.method === 'POST' && origin && !/^http:\/\/(localhost|127\.0\.0\.1):3000$/.test(origin))
      return res.status(403).send('Blocked');
    next();
  });
  app.use(express.urlencoded({ extended: false }));

  const sessions = new Set();
  const token = req => /(?:^|; )session=([^;]+)/.exec(req.headers.cookie || '')?.[1];
  app.get('/login', (req, res) => res.send(loginPage(req.query.error)));
  app.post('/login', (req, res) => {
    if (!process.env.ADMIN_PASSWORD || String(req.body.password || '').toLowerCase() !== process.env.ADMIN_PASSWORD.toLowerCase())
      return res.redirect('/login?error=1');
    const id = randomUUID();
    sessions.add(id);
    res.cookie('session', id, { httpOnly: true, sameSite: 'strict' }).redirect('/');
  });
  app.use((req, res, next) => sessions.has(token(req)) ? next() : res.redirect('/login'));
  app.post('/logout', (req, res) => {
    sessions.delete(token(req));
    res.clearCookie('session').redirect('/login');
  });

  app.get('/', async (req, res) => {
    const snap = await db.collection('orders').orderBy('createdAt', 'desc').get();
    const orders = snap.docs.map(d => d.data()).filter(o => PRODUCTS.includes(o.product));
    const view = ['sales', 'products'].includes(req.query.page) ? req.query.page : 'home';
    if (view !== 'home') {
      const picked = pickPeriod(orders, req.query);
      return res.send(page(view, view === 'sales' ? salesPage(picked) : productsPage(picked)));
    }
    res.send(page('home', homePage(orders), req.query.notice));
  });

  const back = (res, notice) => res.redirect('/?notice=' + encodeURIComponent(notice));
  const sendWhatsApp = async (order, text) => {
    const sock = getSock();
    if (!sock) throw new Error('WhatsApp is not connected');
    await sock.sendMessage(order.customerId, { text });
  };

  app.post('/notify/:id', async (req, res) => {
    const { type } = req.body;
    if (!Object.hasOwn(MESSAGES, type)) return back(res, 'Select a message first');
    const ref = db.collection('orders').doc(req.params.id);
    const order = (await ref.get()).data();
    if (!order) return back(res, 'Order not found');
    const [label, text] = MESSAGES[type];
    if (order.status === 'delivered' && !['confirmed', 'delivered'].includes(type))
      return back(res, 'This order is already delivered');
    if (['soon', 'arrived', 'delivered'].includes(type) && order.status === 'confirmed')
      return back(res, 'Send "Out for delivery" first');
    if (type === 'out') {
      await ref.update({ status: 'out_for_delivery' });
      await sendOnce(req.params.id, 'outForDelivery'); // SMS, only once
    }
    if (type === 'delivered') await ref.update({ status: 'delivered', deliveredAt: Date.now() });
    // claim first, so double clicks cannot send twice
    const claimed = await db.runTransaction(async t => {
      if ((await t.get(ref)).data().wa?.[type]) return false;
      t.update(ref, { [`wa.${type}`]: 'sent' });
      return true;
    });
    if (!claimed) return back(res, `"${label}" was already sent`);
    try {
      await sendWhatsApp(order, text(order));
      back(res, `"${label}" sent on WhatsApp`);
    } catch (e) {
      await ref.update({ [`wa.${type}`]: null });
      back(res, 'Not sent: ' + e.message);
    }
  });

  app.post('/message/:id', async (req, res) => {
    const text = String(req.body.text || '').trim().slice(0, 500);
    if (!text) return back(res, 'Type a message first');
    const order = (await db.collection('orders').doc(req.params.id).get()).data();
    if (!order) return back(res, 'Order not found');
    try {
      await sendWhatsApp(order, `📢 *Update on order #${order.orderId}*\n\n${text}`);
      back(res, 'Your message was sent on WhatsApp');
    } catch (e) {
      back(res, 'Not sent: ' + e.message);
    }
  });

  app.listen(3000, '127.0.0.1', () => console.log('Admin page: http://localhost:3000'));
}