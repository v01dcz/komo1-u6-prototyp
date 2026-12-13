import { randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const users = [
  { id: 'organizer', name: 'Organizátor', role: 'admin' },
  { id: 'jana', name: 'Jana', role: 'member' },
  { id: 'marek', name: 'Marek', role: 'member' },
];
// U ukázkových účtů je ID zároveň přihlašovací jméno.
const hashes = new Map([
  ['organizer', 'e94501f0d4a793766319bddb61d875bb:c25ccc14bd59c4c29b243dd85ea5ea20ff9da76126e846e407c60e2d8fed3827'],
  ['jana', '51593f7b52d5ac8bf424369bd1cc5d93:14e9f4bac40b2dcd23b02bf334f93b88001003b8490f11bba35b1727bd80c31a'],
  ['marek', 'd71b5fc789aedb53e74e988d33dc5680:eef3d823e3a31876040ed82ce54f4dedadb5382f84d620a8d88bf538e780577c'],
]);
const derive = promisify(scrypt);
const products = [
  { id: 'hladka', active: true, name: 'Pšeničná hladká mouka', packages: [{ kg: 5, czk: 120 }] },
  { id: 'polohruba', active: true, name: 'Pšeničná polohrubá mouka', packages: [{ kg: 5, czk: 125 }] },
  { id: 'chlebova', active: true, name: 'Pšeničná chlebová mouka', packages: [{ kg: 2, czk: 62 }, { kg: 3, czk: 88 }] },
  { id: 'zitna', active: true, name: 'Žitná chlebová mouka', packages: [{ kg: 2, czk: 65 }] },
];

const dataDirectory = resolve(process.env.U6_DATA_DIR ?? fileURLToPath(new URL('./.data/', import.meta.url)));
const dataFile = resolve(dataDirectory, 'objednavky.json');
const port = Number(process.env.U6_PORT ?? 4616);
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
]);
const sessions = new Map();
const roundTransitions = { prepared: 'open', open: 'closed', closed: 'ordered', ordered: 'ready' };

function makeItem(product, pack, quantity) {
  return { id: randomUUID(), productId: product.id, name: product.name, kg: pack.kg, czk: pack.czk, quantity, unavailable: 0 };
}

await mkdir(dataDirectory, { recursive: true });
let state;
try {
  state = JSON.parse(await readFile(dataFile, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  state = { rounds: [], orders: [] };
  await writeFile(dataFile, JSON.stringify(state, null, 2), 'utf8');
}

let pending = Promise.resolve();
function update(action) {
  const result = pending.then(async () => {
    const draft = structuredClone(state);
    action(draft);
    const temporary = `${dataFile}.tmp`;
    await writeFile(temporary, JSON.stringify(draft, null, 2), 'utf8');
    await rename(temporary, dataFile);
    state = draft;
  });
  pending = result.catch(() => {});
  return result;
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireRule(value, message, status = 400) {
  if (!value) throw new RequestError(status, message);
}

function cookieUser(req) {
  const cookie = (req.headers.cookie ?? '').split('; ').find(value => value.startsWith('u6_session='));
  return sessions.get(cookie?.slice('u6_session='.length));
}

function sendJson(res, status, value, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(value));
}

async function body(req) {
  requireRule(req.headers['content-type']?.split(';')[0] === 'application/json', 'Neplatný formát požadavku.', 415);
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    requireRule(length <= 16_384, 'Požadavek je příliš velký.', 413);
    chunks.push(chunk);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new RequestError(400, 'Požadavek se nepodařilo načíst.'); }
  requireRule(data && typeof data === 'object' && !Array.isArray(data), 'Neplatný formát požadavku.');
  return data;
}

function view(user) {
  if (!user) return { user: null };
  const admin = user.role === 'admin';
  return {
    user, users: admin ? users : [user],
    products: products.filter(product => product.active),
    rounds: state.rounds.filter(round => admin || round.state !== 'prepared'),
    orders: state.orders.filter(order => admin ? order.state === 'submitted' : order.userId === user.id),
  };
}

function getRound(data, id) {
  const round = data.rounds.find(entry => entry.id === id);
  requireRule(round, 'Kolo neexistuje.', 404);
  return round;
}

function getOrder(data, id) {
  const order = data.orders.find(entry => entry.id === id);
  requireRule(order, 'Objednávka neexistuje.', 404);
  return order;
}

function requireRole(user, role) {
  requireRule(user.role === role, 'K této akci nemáte přístup.', 403);
}

function requireOpen(round) {
  requireRule(round.state === 'open' && Date.parse(round.deadline) > Date.now(), 'Objednávky v tomto kole už měnit nelze.', 409);
}

function touch(order) {
  order.updatedAt = new Date().toISOString();
  order.version += 1;
}

function summary(data, roundId) {
  const groups = new Map();
  for (const order of data.orders) {
    if (order.roundId !== roundId || order.state !== 'submitted') continue;
    for (const item of order.items) {
      const available = item.quantity - item.unavailable;
      if (!available) continue;
      const key = `${item.productId}/${item.kg}/${item.czk}`;
      if (!groups.has(key)) groups.set(key, { name: item.name, kg: item.kg, quantity: 0, weight: 0, total: 0 });
      const group = groups.get(key);
      group.quantity += available;
      group.weight += available * item.kg;
      group.total += available * item.czk;
    }
  }
  return [...groups.values()];
}

function csv(res, roundId) {
  const escape = value => `"${String(value).replaceAll('"', '""')}"`;
  const rows = [['Produkt', 'Balení (kg)', 'Počet balení', 'Hmotnost (kg)', 'Celkem (Kč)']];
  for (const row of summary(state, roundId)) rows.push([row.name, row.kg, row.quantity, row.weight, row.total]);
  res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="souhrn-pro-mlyn.csv"', 'Cache-Control': 'no-store' });
  res.end('\ufeff' + rows.map(row => row.map(escape).join(';')).join('\r\n'));
}

const commands = {
  createRound(data, user, input) {
    requireRole(user, 'admin');
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const location = typeof input.location === 'string' ? input.location.trim() : '';
    const deadline = typeof input.deadline === 'string' && Date.parse(input.deadline);
    const pickup = typeof input.pickup === 'string' && Date.parse(input.pickup);
    requireRule(name && name.length <= 90 && location && location.length <= 130, 'Vyplňte název a místo výdeje.');
    requireRule(deadline > Date.now() && pickup > deadline, 'Uzávěrka musí být v budoucnu a výdej až po ní.');
    data.rounds.unshift({ id: randomUUID(), name, location, deadline: new Date(deadline).toISOString(), pickup: new Date(pickup).toISOString(), state: 'prepared', createdBy: user.id });
  },
  advanceRound(data, user, input) {
    requireRole(user, 'admin');
    const round = getRound(data, input.roundId);
    const next = roundTransitions[round.state];
    requireRule(next && input.next === next, 'Stav kola se mezitím změnil.', 409);
    if (input.next === 'open') {
      requireRule(!data.rounds.some(entry => entry.state === 'open'), 'Nejdřív uzavřete právě otevřené kolo.', 409);
      requireRule(Date.parse(round.deadline) > Date.now(), 'Uzávěrka kola už uplynula.', 409);
    }
    if (next === 'closed') requireRule(Date.now() >= Date.parse(round.deadline), 'Objednávání ještě neskončilo.', 409);
    if (next === 'ordered') requireRule(summary(data, round.id).length > 0, 'V kole není žádné zboží k nákupu.', 409);
    round.state = next;
  },
  setItem(data, user, input) {
    requireRole(user, 'member');
    const round = getRound(data, input.roundId);
    requireOpen(round);
    const product = products.find(entry => entry.active && entry.id === input.productId);
    const pack = product?.packages.find(entry => entry.kg === input.kg);
    requireRule(pack, 'Vyberte některé z povolených balení.');
    requireRule(Number.isSafeInteger(input.quantity) && input.quantity >= 0 && input.quantity <= 999, 'Zadejte celý počet balení od 0 do 999.');
    let order = data.orders.find(entry => entry.roundId === round.id && entry.userId === user.id);
    if (!order) {
      if (!input.quantity) return;
      order = { id: randomUUID(), roundId: round.id, userId: user.id, state: 'draft', items: [], deliveredAt: null, version: 0 };
      data.orders.push(order);
    }
    requireRule(order.state === 'draft', 'Nejdřív objednávku otevřete k úpravám.', 409);
    const existing = order.items.find(item => item.productId === product.id && item.kg === pack.kg);
    if (!input.quantity) order.items = order.items.filter(item => item !== existing);
    else if (existing) existing.quantity = input.quantity;
    else order.items.push(makeItem(product, pack, input.quantity));
    touch(order);
  },
  orderState(data, user, input) {
    requireRole(user, 'member');
    const order = getOrder(data, input.orderId);
    requireRule(order.userId === user.id, 'Objednávka patří jinému odběrateli.', 403);
    requireOpen(getRound(data, order.roundId));
    const next = order.state === 'draft' ? 'submitted' : 'draft';
    requireRule(input.next === next, 'Stav objednávky se mezitím změnil.', 409);
    requireRule(next !== 'submitted' || order.items.length > 0, 'Nejdřív přidejte zboží do objednávky.');
    order.state = next;
    touch(order);
  },
  availability(data, user, input) {
    requireRole(user, 'admin');
    const order = getOrder(data, input.orderId);
    const round = getRound(data, order.roundId);
    requireRule(['closed', 'ordered', 'ready'].includes(round.state) && order.state === 'submitted' && !order.deliveredAt,
      'Dostupnost lze upravit po uzavření kola u odeslané a nedodané objednávky.', 409);
    requireRule(input.version === order.version, 'Objednávka se mezitím změnila. Načetli jsme novější údaje.', 409);
    const item = order.items.find(entry => entry.id === input.itemId);
    requireRule(item, 'Položka neexistuje.', 404);
    requireRule(Number.isSafeInteger(input.unavailable) && input.unavailable >= 0 && input.unavailable <= item.quantity, 'Nedostupný počet musí být mezi nulou a objednaným množstvím.');
    item.unavailable = input.unavailable;
    touch(order);
  },
  deliver(data, user, input) {
    requireRole(user, 'admin');
    const order = getOrder(data, input.orderId);
    requireRule(getRound(data, order.roundId).state === 'ready' && order.state === 'submitted' && !order.deliveredAt,
      'Dodání lze potvrdit při výdeji odeslané objednávky.', 409);
    requireRule(input.version === order.version, 'Objednávka se mezitím změnila. Načetli jsme novější údaje.', 409);
    requireRule(order.items.some(item => item.quantity > item.unavailable), 'V objednávce už není nic k předání.');
    order.deliveredAt = new Date().toISOString();
    touch(order);
  },
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    if (req.method === 'GET' && assets.has(pathname)) {
      const [path, contentType] = assets.get(pathname);
      const content = await readFile(new URL(`./public/${path}`, import.meta.url));
      res.writeHead(200, { 'Content-Type': contentType, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' });
      res.end(content);
      return;
    }
    const user = cookieUser(req);
    if (req.method === 'GET' && pathname === '/api/session') {
      sendJson(res, 200, view(user));
      return;
    }
    if (req.method === 'POST' && pathname === '/api/login') {
      const input = await body(req);
      const chosen = users.find(entry => entry.id === input.login);
      const [salt, expected] = hashes.get(chosen?.id ?? 'jana').split(':');
      const supplied = await derive(typeof input.password === 'string' ? input.password : '', salt, 32);
      requireRule(chosen && timingSafeEqual(Buffer.from(expected, 'hex'), supplied), 'Nesprávné jméno nebo heslo.', 401);
      const previous = (req.headers.cookie ?? '').match(/(?:^|; )u6_session=([^;]+)/)?.[1];
      sessions.delete(previous);
      const token = randomUUID();
      sessions.set(token, chosen);
      sendJson(res, 200, view(chosen), { 'Set-Cookie': `u6_session=${token}; HttpOnly; SameSite=Strict; Path=/` });
      return;
    }
    if (req.method === 'POST' && pathname === '/api/logout') {
      await body(req);
      sessions.delete((req.headers.cookie ?? '').match(/(?:^|; )u6_session=([^;]+)/)?.[1]);
      sendJson(res, 200, view(null), { 'Set-Cookie': 'u6_session=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/' });
      return;
    }
    requireRule(user, 'Přihlaste se znovu.', 401);
    if (req.method === 'GET' && (pathname === '/api/summary' || pathname === '/api/summary.csv')) {
      requireRole(user, 'admin');
      const round = getRound(state, url.searchParams.get('round'));
      requireRule(!['prepared','open'].includes(round.state), 'Souhrn vznikne po uzavření kola.', 409);
      if (pathname.endsWith('.csv')) csv(res, round.id);
      else sendJson(res, 200, { rows: summary(state, round.id) });
      return;
    }
    if (req.method === 'POST' && pathname === '/api/action') {
      const input = await body(req);
      requireRule(Object.hasOwn(commands, input.action), 'Neznámá akce.', 404);
      await update(draft => commands[input.action](draft, user, input));
      sendJson(res, 200, view(user));
      return;
    }
    sendJson(res, 404, { error: 'Stránka neexistuje.' });
  } catch (error) {
    if (!error.status) console.error(error);
    if (!res.headersSent) sendJson(res, error.status ?? 500, { error: error.status ? error.message : 'Požadavek se nepodařilo dokončit.' });
  }
});

server.listen(port, '127.0.0.1', () => console.log(`U6: http://127.0.0.1:${server.address().port}/`));
