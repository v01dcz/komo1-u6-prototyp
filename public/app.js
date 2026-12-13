const app = document.querySelector('#app');
const profile = document.querySelector('#profile');
const announcement = document.querySelector('#announcement');
const money = new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK', maximumFractionDigits: 0 });
const date = new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'medium', timeStyle: 'short' });
const labels = { prepared: 'Připravené', open: 'Otevřené', closed: 'Uzavřené', ordered: 'Objednané', ready: 'K vyzvednutí' };
const roundActions = { prepared: ['open', 'Otevřít objednávání'], open: ['closed', 'Uzavřít kolo'], closed: ['ordered', 'Označit jako objednané'], ordered: ['ready', 'Zpřístupnit výdej'] };
const paths = {
  calendar: 'M3 5h18v16H3z M16 3v4M8 3v4M3 10h18M7 14h2m4 0h3m-9 3h2',
  pin: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  basket: 'M2 9h20l-3 11H5L2 9Zm5 0 3-6m7 6-3-6M9 13l.5 3m5.5-3-.5 3',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
  lock: 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  bag: 'M6 3h12l-1 4 2 4v10H5V11l2-4z M7 7h10M12 18v-7m0 5-3-2m3 0 3-2',
  plus: 'M5 12h14M12 5v14', minus: 'M5 12h14', arrow: 'M4 12h16m-6-6 6 6-6 6',
  exit: 'M10 4H4v16h6M9 12h12m-5-5 5 5-5 5', check: 'M4 12l5 5 11-11',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  list: 'M9 6h12M9 12h12M9 18h12M3 6h1m-1 6h1m-1 6h1',
  refresh: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
};
const icon = name => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
const html = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
const cash = value => money.format(value);
const precise = new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'medium', timeStyle: 'medium' });
const when = value => (new Date(value).getSeconds() ? precise : date).format(new Date(value));
const available = item => item.quantity - item.unavailable;
const total = (rows, get) => rows.reduce((sum, row) => sum + get(row), 0);
const currentRound = () => data.rounds.find(round => round.id === roundId);
const ownOrder = round => data.orders.find(order => order.roundId === round.id && order.userId === data.user.id);
const roundOpen = round => round.state === 'open' && Date.parse(round.deadline) > Date.now();
const packages = new Map();
let data, roundId, selectedOrder, timer, noticeTimer;
let creating = false, busy = false;

async function request(path, payload) {
  const response = await fetch('/api/' + path, payload === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  const value = await response.json();
  if (!response.ok) throw Object.assign(new Error(value.error), { status: response.status });
  return value;
}

function notice(message, error = false) {
  clearTimeout(noticeTimer);
  announcement.textContent = message;
  announcement.classList.toggle('error', error);
  announcement.hidden = false;
  noticeTimer = setTimeout(() => { announcement.hidden = true; }, 3500);
}

async function run(action) {
  if (busy) return;
  busy = true;
  app.setAttribute('aria-busy', 'true');
  announcement.hidden = true;
  try {
    await action();
  } catch (error) {
    if (error.status === 401 || error.status === 409) {
      try { await refresh(); } catch { app.textContent = 'Obnovte prosím stránku.'; }
    }
    notice(error.message, true);
  } finally {
    busy = false;
    app.setAttribute('aria-busy', 'false');
  }
}

async function mutate(action, values, message) {
  const updated = await request('action', { action, ...values });
  if (action === 'createRound') {
    roundId = updated.rounds[0].id;
    selectedOrder = null;
    creating = false;
  }
  data = updated;
  await render();
  if (message) notice(message);
}

function login() {
  return `<form class="card login" id="login">
    <h1>Přihlášení</h1>
    <label>Účet<select name="login" autocomplete="username">
      <option value="organizer">Organizátor</option>
      <option value="jana">Jana · odběratelka</option>
      <option value="marek">Marek · odběratel</option>
    </select></label>
    <label>Heslo<input name="password" type="password" required autocomplete="current-password"></label>
    <button class="primary">Přihlásit se ${icon('arrow')}</button>
  </form>`;
}

function heading(round, admin, label) {
  const state = ['open','prepared'].includes(round.state) && Date.parse(round.deadline) <= Date.now() ? 'Po uzávěrce' : labels[round.state];
  const picker = data.rounds.length > 1 ? `<select id="round-select" aria-label="Objednávkové kolo"><option selected disabled value="">Změnit kolo</option>${data.rounds.map(r =>
    `<option value="${html(r.id)}">${html(r.name)} · ${when(r.deadline)}</option>`).join('')}</select>` : '';
  return `<div class="top"><div class="title"><h1>${html(round.name)}</h1><span class="tag">${label ?? state}</span></div>
    <div class="tools">${picker}${admin ? '<button data-action="new-round">'+icon('plus')+'Nové kolo</button>' : ''}</div></div>
    <section class="facts">
      ${[['clock','Uzávěrka',when(round.deadline)],['calendar','Termín výdeje',when(round.pickup)],['pin','Místo výdeje',html(round.location)]].map(([symbol,title,value]) =>
        `<div>${icon(symbol)}<div><small>${title}</small><strong>${value}</strong></div></div>`).join('')}
    </section>`;
}

function productCard(product) {
  const kg = packages.get(product.id) ?? product.packages[0].kg;
  const pack = product.packages.find(entry => entry.kg === kg);
  const title = html(product.name);
  return `<article class="product">
    <span class="symbol ${product.id}">${icon('bag')}</span>
    <h3>${title}</h3>
    <div class="packs">${product.packages.length > 1 ? product.packages.map(option =>
        `<button data-action="pack" data-product="${product.id}" data-kg="${option.kg}" aria-pressed="${kg === option.kg}">${option.kg} kg</button>`).join('')
        : `<span>${kg} kg</span>`}</div>
    <strong>${cash(pack.czk)}</strong>
    <button class="add" data-action="add" data-product="${product.id}" data-kg="${kg}" aria-label="Přidat ${title}, ${kg} kg">${icon('plus')}Přidat</button>
  </article>`;
}

function basket(round, order, editable) {
  const items = order?.items ?? [];
  const count = total(items, available);
  const weight = total(items, item => available(item) * item.kg);
  const cost = total(items, item => available(item) * item.czk);
  const submitted = order?.state === 'submitted';
  const tag = order?.deliveredAt ? 'Dodaná' : submitted ? 'Odeslaná' : editable ? 'Rozpracovaná' : 'Neodeslaná';
  let action = '';
  if (editable && items.length) action = `<button class="primary wide" data-action="submit">Odeslat objednávku ${icon('arrow')}</button>`;
  if (roundOpen(round) && submitted) action = '<button class="wide" data-action="edit">Upravit objednávku</button>';
  let note = '';
  if (!editable && !submitted) note = 'Do uzávěrky jste neodeslali objednávku.';
  else if (order?.deliveredAt) note = 'Předáno ' + when(order.deliveredAt);
  else if (submitted && !count) note = 'Žádné zboží není dostupné. K výdeji nechoďte.';
  return `<aside class="card basket" id="basket">
    <div class="head"><h2>${icon('basket')}Moje objednávka</h2>${items.length ? `<small>${tag}</small>` : ''}</div>
    ${items.length ? `<ul>${items.map(item => `<li>
      <div><strong>${html(item.name)}</strong><small>${available(item)} × ${item.kg} kg${item.unavailable ? ` <span class="warning">Nedostupné: ${item.unavailable} z ${item.quantity}</span>` : ''}</small></div>
      ${editable ? `<div class="stepper">${[-1,1].map(delta =>
        `<button data-action="adjust" data-item="${item.id}" data-delta="${delta}" aria-label="${delta < 0 ? 'Ubrat' : 'Přidat'} balení, ${html(item.name)}, ${item.kg} kg">${icon(delta < 0 ? 'minus' : 'plus')}</button>`).join('<b>'+item.quantity+'</b>')}</div>` : ''}<strong>${cash(available(item) * item.czk)}</strong></li>`).join('')}</ul>
    <div class="sum"><div>Celkem<small>${count} bal. · ${weight} kg</small></div><b>${cash(cost)}</b></div>` :
    editable ? `<div class="empty">${icon('basket')}Košík je prázdný.</div>` : ''}
    ${note ? `<p class="note">${note}</p>` : ''}${action}
  </aside>`;
}

function memberView(round) {
  const order = ownOrder(round);
  const editable = roundOpen(round) && order?.state !== 'submitted';
  const count = total(order?.items ?? [], available);
  const label = order?.deliveredAt ? 'Předáno' : !count && order?.state === 'submitted' ? 'Bez předání'
    : round.state === 'ready' && order?.state !== 'submitted' ? 'Uzavřené' : null;
  return heading(round, false, label) + `<div class="${editable ? 'layout' : 'single'}">${editable ? `
    <section class="card offer"><div class="head"><h2>${icon('list')}Nabídka</h2>
      ${count ? `<a class="jump" href="#basket" aria-label="Moje objednávka">${icon('basket')}${count} bal.</a>` : ''}</div>
      ${data.products.map(productCard).join('')}</section>` : ''}${basket(round, order, editable)}</div>`;
}

function localDate(value) {
  const time = new Date(value - new Date(value).getTimezoneOffset() * 60000);
  return time.toISOString().slice(0, 16);
}

function createForm() {
  const now = Date.now();
  return `<form class="card round-form" id="new-round"><h1>Nové kolo</h1>
    <label>Název kola<input name="name" required maxlength="90" placeholder="Společný nákup mouky"></label>
    <div class="fields">
    <label>Uzávěrka<input name="deadline" type="datetime-local" step="1" required value="${localDate(now + 3 * 86400000)}"></label>
    <label>Termín výdeje<input name="pickup" type="datetime-local" step="1" required value="${localDate(now + 5 * 86400000)}"></label>
    </div><label>Místo výdeje<input name="location" required maxlength="130" placeholder="U organizátora"></label>
    <div class="tools"><button class="primary">Připravit kolo ${icon('arrow')}</button>${data.rounds.length ? '<button type="button" data-action="cancel">Zpět</button>' : ''}</div></form>`;
}
const buyer = order => html(data.users.find(user => user.id === order.userId).name);
function orderDetail(round, order) {
  const hasGoods = order.items.some(item => available(item) > 0);
  const canEdit = round.state !== 'open' && !order.deliveredAt;
  return `<section class="card detail"><h2>${icon('user')}${buyer(order)}</h2>
    ${order.items.map(item => `<div class="detail-item"><div><strong>${html(item.name)}</strong>
      <small>${item.quantity} × ${item.kg} kg · ${round.state === 'open' ? 'Objednáno' : order.deliveredAt ? 'Předáno' : 'K výdeji'} ${available(item)} bal.</small></div>
      ${canEdit ? `<form data-form="availability" data-order="${order.id}" data-item="${item.id}" data-version="${order.version}"><label>Nedostupná balení<input name="unavailable" type="number" min="0" max="${item.quantity}" step="1" value="${item.unavailable}" required></label><button>Uložit</button></form>` : ''}</div>`).join('')}
    ${canEdit && round.state === 'ready' && hasGoods ? `<button class="primary" data-action="deliver" data-order="${order.id}" data-version="${order.version}">${icon('check')}Potvrdit předání</button>` : ''}
    ${!hasGoods ? '<p class="note">Nic k předání. Informujte odběratele osobně.</p>' : ''}
    ${order.deliveredAt ? `<p class="note">Předáno ${when(order.deliveredAt)}</p>` : ''}</section>`;
}

function supplier(round, rows, hasOrders) {
  return `<section class="card supplier"><div class="head"><h2>${icon('list')}Souhrn pro mlýn</h2>
    ${rows.length ? `<a class="button" href="/api/summary.csv?round=${encodeURIComponent(round.id)}" download>${icon('download')}CSV</a>` : ''}</div>
    ${rows.length ? `<div class="scroll"><table><thead><tr><th>Produkt</th><th>Balení</th><th>Počet</th><th>Hmotnost</th><th>Celkem</th></tr></thead>
    <tbody>${rows.map(row => `<tr><td>${html(row.name)}</td><td>${row.kg} kg</td><td>${row.quantity}</td><td>${row.weight} kg</td><td>${cash(row.total)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><th colspan="2">Celkem</th><td>${total(rows,r=>r.quantity)}</td><td>${total(rows,r=>r.weight)} kg</td><td>${cash(total(rows,r=>r.total))}</td></tr></tfoot></table></div>` :
    `<p>${hasOrders ? 'Žádné zboží není dostupné.' : 'Nikdo neodeslal objednávku. Kolo končí bez nákupu.'}</p>`}</section>`;
}

function adminView(round, rows) {
  const orders = data.orders.filter(order => order.roundId === round.id);
  const detail = orders.find(order => order.id === selectedOrder);
  let action = roundActions[round.state];
  if (roundOpen(round) || (round.state === 'closed' && !rows?.length) ||
      (round.state === 'prepared' && Date.parse(round.deadline) <= Date.now())) action = null;
  const list = `<section class="card orders"><div class="head"><h2>${icon('basket')}Odeslané objednávky</h2><b>${orders.length}</b></div>
    ${orders.map(order => `<button class="order-row" aria-pressed="${order.id === selectedOrder}" data-action="select-order" data-order="${order.id}">
      <strong>${buyer(order)}</strong><span>${order.deliveredAt ? 'Dodaná' : order.items.every(item=>!available(item)) ? 'Bez předání' : round.state === 'ready' ? 'K vyzvednutí' : 'Odeslaná'} ${icon('arrow')}</span></button>`).join('') || '<p>Zatím žádné objednávky.</p>'}</section>`;
  return heading(round, true) + `
    ${action ? `<div class="advance"><button class="primary" data-action="advance" data-next="${action[0]}">${action[1]}${icon('arrow')}</button></div>` : ''}
    ${round.state !== 'prepared' ? `<div class="${rows ? 'layout' : 'single'}">${rows ? supplier(round, rows, orders.length) : ''}${list}</div>` : ''}
    ${detail ? orderDetail(round, detail) : ''}`;
}

async function refresh() {
  data = await request('session');
  await render();
}

async function render() {
  clearTimeout(timer);
  if (!data.user) {
    roundId = selectedOrder = null;
    creating = false;
    packages.clear();
    profile.innerHTML = '';
    app.innerHTML = login();
    return;
  }
  profile.innerHTML = `<button id="refresh" aria-label="Obnovit" title="Obnovit">${icon('refresh')}</button><span>${html(data.user.name)}</span><button id="logout" aria-label="Odhlásit se" title="Odhlásit se">${icon('exit')}</button>`;
  const admin = data.user.role === 'admin';
  if (!currentRound()) roundId = (data.rounds.find(r => r.state === 'open') ?? data.rounds[0])?.id;
  const round = currentRound();
  if (admin && (!round || creating)) { app.innerHTML = createForm(); return; }
  if (!round) { app.innerHTML = '<div class="card empty">Organizátor zatím neotevřel žádné kolo.</div>'; return; }
  if (roundOpen(round)) {
    const delay = Math.min(2147483647, Date.parse(round.deadline) - Date.now() + 50);
    timer = setTimeout(() => run(refresh), delay);
  }
  if (admin) {
    const summary = ['open','prepared'].includes(round.state) ? null : await request('summary?round=' + encodeURIComponent(round.id));
    app.innerHTML = adminView(round, summary?.rows);
  } else app.innerHTML = memberView(round);
}

profile.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (button?.id === 'logout') run(async () => { data = await request('logout', {}); await render(); });
  if (button?.id === 'refresh') run(refresh);
});

app.addEventListener('change', event => {
  if (event.target.id !== 'round-select') return;
  run(async () => {
    roundId = event.target.value;
    selectedOrder = null;
    await refresh();
  });
});

app.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  run(async () => {
    const round = currentRound();
    const { action, product, kg, item, delta, next, order, version } = button.dataset;
    const own = ownOrder(round);
    switch (action) {
      case 'pack': {
        packages.set(product, Number(kg));
        const listing = data.products.find(entry => entry.id === product);
        button.closest('.product').outerHTML = productCard(listing);
        app.querySelector(`[data-action="pack"][data-product="${product}"][data-kg="${kg}"]`)?.focus();
        break;
      }
      case 'add': {
        const existing = own?.items.find(entry => entry.productId === product && entry.kg === Number(kg));
        await mutate('setItem', { roundId, productId: product, kg: Number(kg), quantity: (existing?.quantity ?? 0) + 1 });
        app.querySelector(`[data-action="add"][data-product="${product}"]`)?.focus({ preventScroll: true });
        break;
      }
      case 'adjust': {
        const entry = own.items.find(candidate => candidate.id === item);
        await mutate('setItem', { roundId, productId: entry.productId, kg: entry.kg, quantity: entry.quantity + Number(delta) });
        app.querySelector(`[data-action="adjust"][data-item="${item}"][data-delta="${delta}"]`)?.focus({ preventScroll: true });
        break;
      }
      case 'submit': await mutate('orderState', { orderId: own.id, next: 'submitted' }, 'Objednávka je odeslaná.'); break;
      case 'edit': await mutate('orderState', { orderId: own.id, next: 'draft' }, 'Po úpravě objednávku znovu odešlete.'); break;
      case 'new-round': creating = true; await render(); document.querySelector('#new-round input').focus(); break;
      case 'cancel': creating = false; await refresh(); break;
      case 'advance': await mutate('advanceRound', { roundId, next }); break;
      case 'select-order': selectedOrder = order; await render(); app.querySelector('.detail')?.scrollIntoView({ block: 'nearest' }); break;
      case 'deliver': await mutate('deliver', { orderId: order, version: Number(version) }, 'Předání potvrzeno.'); break;
    }
  });
});

app.addEventListener('submit', event => {
  event.preventDefault();
  const form = event.target;
  const fields = Object.fromEntries(new FormData(form));
  run(async () => {
    if (form.id === 'login') {
      data = await request('login', fields);
      await render();
    } else if (form.id === 'new-round') {
      const values = { ...fields, deadline: new Date(fields.deadline).toISOString(), pickup: new Date(fields.pickup).toISOString() };
      await mutate('createRound', values);
    } else if (form.dataset.form === 'availability') {
      const { order, item, version } = form.dataset;
      await mutate('availability', { orderId: order, itemId: item, version: Number(version), unavailable: Number(fields.unavailable) }, 'Dostupnost uložena.');
    }
  });
});

await run(refresh);
