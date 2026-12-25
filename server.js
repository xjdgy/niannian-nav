'use strict';
/* 导航站后台：Node 内置模块，无第三方依赖。
   权限：链接/公告/一言/背景/分享图片仅管理员改；留言大家发、管理员删；留言与图片点赞按浏览器 voterId 防重复（再点取消）。 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const DATA_FILE = path.resolve(process.env.DATA_FILE || path.join(__dirname, 'data.json'));
const INDEX_FILE = path.join(__dirname, 'index.html');
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';
const BACKGROUND_DIR = path.resolve(process.env.BACKGROUND_DIR || path.join(path.dirname(DATA_FILE), 'uploads'));
const MAX_BACKGROUND_BYTES = 8 * 1024 * 1024;
const MAX_GALLERY_BYTES = 12 * 1024 * 1024;
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_MAX_FAILS = 3;
const LOGIN_LOCK_MINUTES = Math.min(1440, Math.max(1, Number(process.env.LOGIN_LOCK_MINUTES || 30) || 30));
const LOGIN_LOCK_MS = LOGIN_LOCK_MINUTES * 60 * 1000;
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
// 管理员 IP 白名单：逗号/空格分隔，支持单个 IP 与 CIDR（如 203.0.113.10,198.51.100.0/24）；未设置 = 不限制
const ADMIN_IP_WHITELIST = parseIpWhitelist(process.env.ADMIN_IP_WHITELIST);

if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 8) {
  console.error('请先设置环境变量 ADMIN_PASSWORD（至少 8 位），例如：ADMIN_PASSWORD="你的强密码" node server.js');
  process.exit(1);
}

const DEFAULT_NOTICE = {
  title: '这里是公告栏',
  body: '个人导航站。默认只显示常用，搜索能找到全部链接；留言和赏图在页面下方。'
};
const DEFAULT_PROFILE = {
  siteName: '念念小站',
  ownerName: '念念',
  ownerTagline: '站长 · 欢迎来到我的小站 🐾',
  heroTitle: '把常用的，都放在一处。'
};
const DEFAULT_QUOTES = [
  ['念念不忘，必有回响。', '念念'],
  ['把日子过成值得记录的样子。', '念念小站'],
  ['君知妾有夫，赠妾双明珠。', '张籍《节妇吟》'],
  ['山重水复疑无路，柳暗花明又一村。', '陆游'],
  ['不积跬步，无以至千里。', '《荀子》'],
  ['海内存知己，天涯若比邻。', '王勃'],
  ['今日事，今日毕；明日事，明日再说也不迟。', '念念'],
  ['星光不问赶路人，时光不负有心人。', '佚名']
].map(([text, from]) => ({ id: crypto.randomUUID(), text, from }));
let db = { links: [], comments: [], gallery: [], profile: { ...DEFAULT_PROFILE }, notice: { ...DEFAULT_NOTICE }, quotes: DEFAULT_QUOTES, background: null, loginLocks: {}, stats: { days: {}, recent: [] } };
function load() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.links)) db.links = parsed.links;
    if (Array.isArray(parsed.comments)) db.comments = parsed.comments;
    if (Array.isArray(parsed.gallery)) db.gallery = parsed.gallery.filter(g => g && g.id && g.file).map(g => ({
      id: String(g.id), title: String(g.title || '未命名').slice(0, 80), desc: String(g.desc || '').slice(0, 500),
      file: path.basename(String(g.file)), mime: String(g.mime || 'image/jpeg'),
      time: Number(g.time) || Date.now(), likes: Array.isArray(g.likes) ? g.likes.map(String) : []
    }));
    if (parsed.profile && typeof parsed.profile === 'object') {
      db.profile = {
        siteName: String(parsed.profile.siteName || DEFAULT_PROFILE.siteName).slice(0, 40),
        ownerName: String(parsed.profile.ownerName || DEFAULT_PROFILE.ownerName).slice(0, 40),
        ownerTagline: String(parsed.profile.ownerTagline || DEFAULT_PROFILE.ownerTagline).slice(0, 100),
        heroTitle: String(parsed.profile.heroTitle || DEFAULT_PROFILE.heroTitle).slice(0, 80)
      };
    }
    if (parsed.notice && typeof parsed.notice === 'object') {
      db.notice = {
        title: String(parsed.notice.title || DEFAULT_NOTICE.title).slice(0, 60),
        body: String(parsed.notice.body || '').slice(0, 1000)
      };
    }
    if (Array.isArray(parsed.quotes) && parsed.quotes.length) {
      db.quotes = parsed.quotes
        .filter(q => q && String(q.text || '').trim())
        .map(q => ({ id: String(q.id || crypto.randomUUID()), text: String(q.text).slice(0, 200), from: String(q.from || '佚名').slice(0, 60) }));
      if (!db.quotes.length) db.quotes = DEFAULT_QUOTES;
    }
    if (parsed.background && typeof parsed.background === 'object' && parsed.background.file) {
      db.background = {
        file: path.basename(String(parsed.background.file)),
        mime: String(parsed.background.mime || 'image/jpeg'),
        updatedAt: Number(parsed.background.updatedAt) || Date.now()
      };
    }
    if (parsed.loginLocks && typeof parsed.loginLocks === 'object' && !Array.isArray(parsed.loginLocks)) {
      const now = Date.now();
      for (const [key, rec] of Object.entries(parsed.loginLocks)) {
        if (!/^[a-f0-9]{64}$/.test(key) || !rec || typeof rec !== 'object') continue;
        const fails = Math.max(0, Math.min(LOGIN_MAX_FAILS, Number(rec.fails) || 0));
        const lockedUntil = Number(rec.lockedUntil) || 0;
        const lastFailAt = Number(rec.lastFailAt) || 0;
        if (lockedUntil > now || (fails > 0 && now - lastFailAt < 24 * 60 * 60 * 1000)) {
          db.loginLocks[key] = { fails, lockedUntil, lastFailAt };
        }
      }
    }
    if (parsed.stats && Array.isArray(parsed.stats.recent)) {
      db.stats.recent = parsed.stats.recent.filter(r => r && r.ip).slice(0, 200).map(r => ({
        time: Number(r.time) || Date.now(), ip: String(r.ip).slice(0, 64), ua: String(r.ua || '').slice(0, 160)
      }));
    }
    if (parsed.stats && parsed.stats.days && typeof parsed.stats.days === 'object' && !Array.isArray(parsed.stats.days)) {
      for (const [day, rec] of Object.entries(parsed.stats.days)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !rec || typeof rec !== 'object') continue;
        db.stats.days[day] = {
          pv: Math.max(0, Number(rec.pv) || 0),
          visitors: Array.isArray(rec.visitors) ? [...new Set(rec.visitors.map(String).filter(v => /^[a-f0-9]{64}$/.test(v)))].slice(0, 20000) : []
        };
      }
    }
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('读取 data.json 失败，将以空数据启动：', e.message);
    save();
  }
  // 兼容旧留言结构
  for (const c of db.comments) if (!Array.isArray(c.likes)) c.likes = [];
  for (const g of db.gallery) if (!Array.isArray(g.likes)) g.likes = [];
}
function save() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}
load();

const sessions = new Map(); // token -> expiresAt
const rate = new Map(); // key -> [timestamps]
function rateLimited(key, limit, windowMs) {
  const now = Date.now();
  const arr = (rate.get(key) || []).filter(t => now - t < windowMs);
  arr.push(now);
  rate.set(key, arr);
  return arr.length > limit;
}
function sha(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function safeEqual(a, b) {
  const ha = Buffer.from(sha(a)), hb = Buffer.from(sha(b));
  return crypto.timingSafeEqual(ha, hb);
}
function clientIp(req) {
  if (TRUST_PROXY) {
    const real = String(req.headers['x-real-ip'] || '').trim();
    if (real && real.length <= 64) return real;
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (forwarded && forwarded.length <= 64) return forwarded;
  }
  return req.socket.remoteAddress || 'unknown';
}
function normalizeIp(raw) {
  let ip = String(raw || '').trim().toLowerCase();
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  const zone = ip.indexOf('%');
  if (zone >= 0) ip = ip.slice(0, zone);
  if (ip.startsWith('::ffff:')) { // IPv4 映射地址按 IPv4 比较
    const rest = ip.slice(7);
    if (/^\d+\.\d+\.\d+\.\d+$/.test(rest)) ip = rest;
  }
  return ip;
}
function ipv4ToBytes(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const bytes = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p) || Number(p) > 255) return null;
    bytes.push(Number(p));
  }
  return bytes;
}
function ipv6ToBytes(ip) {
  let s = ip;
  if (s.includes('.')) { // 内嵌 IPv4，如 ::ffff:1.2.3.4（normalize 后一般已处理）
    const lastColon = s.lastIndexOf(':');
    if (lastColon < 0) return null;
    const v4 = ipv4ToBytes(s.slice(lastColon + 1));
    if (!v4) return null;
    s = s.slice(0, lastColon + 1) + ((v4[0] << 8) | v4[1]).toString(16) + ':' + ((v4[2] << 8) | v4[3]).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const parseGroups = part => part === '' ? [] : part.split(':').map(g => /^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN);
  let groups;
  if (halves.length === 2) {
    const left = parseGroups(halves[0]);
    const right = parseGroups(halves[1]);
    if (left.length + right.length > 7) return null;
    groups = [...left, ...Array(8 - left.length - right.length).fill(0), ...right];
  } else {
    groups = parseGroups(s);
    if (groups.length !== 8) return null;
  }
  if (groups.some(g => Number.isNaN(g))) return null;
  const bytes = [];
  for (const g of groups) bytes.push(g >> 8, g & 0xff);
  return bytes;
}
function ipToBytes(raw) {
  const ip = normalizeIp(raw);
  if (!ip) return null;
  return ip.includes(':') ? ipv6ToBytes(ip) : ipv4ToBytes(ip);
}
function parseIpWhitelist(raw) {
  const text = String(raw || '').trim();
  if (!text) return null; // 未设置 = 不限制
  const entries = [];
  for (const part of text.split(/[,\s]+/).filter(Boolean)) {
    const seg = part.split('/');
    const bytes = seg.length <= 2 ? ipToBytes(seg[0]) : null;
    const maxPrefix = bytes ? bytes.length * 8 : 0;
    let prefix = maxPrefix;
    if (bytes && seg.length === 2) {
      if (!/^\d{1,3}$/.test(seg[1]) || Number(seg[1]) > maxPrefix) prefix = -1;
      else prefix = Number(seg[1]);
    }
    if (!bytes || prefix < 0) {
      console.error(`ADMIN_IP_WHITELIST 配置有误：「${part}」不是合法的 IP 或 CIDR，服务拒绝启动（避免白名单失效或把自己锁在外面）`);
      process.exit(1);
    }
    entries.push({ bytes, prefix });
  }
  return entries.length ? entries : null;
}
function ipAllowed(ip) {
  if (!ADMIN_IP_WHITELIST) return true;
  const bytes = ipToBytes(ip);
  if (!bytes) return false;
  return ADMIN_IP_WHITELIST.some(entry => {
    if (entry.bytes.length !== bytes.length) return false;
    const fullBytes = Math.floor(entry.prefix / 8);
    for (let i = 0; i < fullBytes; i++) if (entry.bytes[i] !== bytes[i]) return false;
    const remain = entry.prefix % 8;
    if (remain) {
      const mask = (0xff << (8 - remain)) & 0xff;
      if ((entry.bytes[fullBytes] & mask) !== (bytes[fullBytes] & mask)) return false;
    }
    return true;
  });
}
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function isAdmin(req) {
  if (!ipAllowed(clientIp(req))) return false; // 白名单外即使有会话 Cookie 也不是管理员
  const token = parseCookies(req).nav_session;
  if (!token) return false;
  const exp = sessions.get(token);
  if (!exp || exp < Date.now()) { sessions.delete(token); return false; }
  return true;
}
function sendJson(res, code, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin'
  }, extraHeaders || {}));
  res.end(body);
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 16384) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}
function readRaw(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > maxBytes) { const e = new Error('too large'); e.code = 'TOO_LARGE'; reject(e); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
function detectImage(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: 'png', mime: 'image/png' };
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  return null;
}
function backgroundPath() {
  return db.background ? path.join(BACKGROUND_DIR, path.basename(db.background.file)) : null;
}
function publicSite() {
  const hasBackground = !!(db.background && fs.existsSync(backgroundPath()));
  return {
    profile: db.profile,
    notice: db.notice,
    quotes: db.quotes,
    backgroundUrl: hasBackground ? `/api/background?v=${db.background.updatedAt}` : null
  };
}
const clean = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
function publicComment(c, voterHash) {
  return {
    id: c.id, name: c.name, text: c.text, time: c.time,
    likes: Array.isArray(c.likes) ? c.likes.length : 0,
    liked: voterHash ? (c.likes || []).includes(voterHash) : false
  };
}

function publicGallery(g, voterHash) {
  return {
    id: g.id, title: g.title, desc: g.desc, time: g.time,
    imageUrl: `/api/gallery/${encodeURIComponent(g.id)}/image`,
    likes: Array.isArray(g.likes) ? g.likes.length : 0,
    liked: voterHash ? (g.likes || []).includes(voterHash) : false
  };
}
function shanghaiDay(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
function publicStats() {
  const today = shanghaiDay();
  const days = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const day = shanghaiDay(d);
    const rec = db.stats.days[day] || { pv: 0, visitors: [] };
    days.push({ day, pv: rec.pv || 0, uv: (rec.visitors || []).length });
  }
  const sum = arr => arr.reduce((a, b) => a + b, 0);
  const allDays = Object.values(db.stats.days);
  const allVisitors = new Set();
  for (const rec of allDays) for (const v of (rec.visitors || [])) allVisitors.add(v);
  const last7 = days.slice(-7), last30 = days;
  const todayRec = days[days.length - 1] || { pv: 0, uv: 0 };
  return {
    today,
    site: {
      adminLinks: db.links.length,
      comments: db.comments.length,
      gallery: db.gallery.length,
      quotes: db.quotes.length,
      commentLikes: db.comments.reduce((a, c) => a + (Array.isArray(c.likes) ? c.likes.length : 0), 0),
      galleryLikes: db.gallery.reduce((a, g) => a + (Array.isArray(g.likes) ? g.likes.length : 0), 0)
    },
    visits: {
      todayPv: todayRec.pv, todayUv: todayRec.uv,
      weekPv: sum(last7.map(d => d.pv)), weekUv: sum(last7.map(d => d.uv)),
      monthPv: sum(last30.map(d => d.pv)), monthUv: sum(last30.map(d => d.uv)),
      totalPv: sum(allDays.map(d => d.pv || 0)), totalUv: allVisitors.size
    },
    days,
    recent: (db.stats.recent || []).slice(0, 50)
  };
}
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const ip = clientIp(req);

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = fs.readFileSync(INDEX_FILE);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': html.length,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'same-origin'
      });
      return res.end(html);
    }
    if (req.method === 'GET' && url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (req.method === 'GET' && url.pathname === '/healthz') return sendJson(res, 200, { ok: true });

    if (req.method === 'GET' && url.pathname === '/api/me') {
      return sendJson(res, 200, { admin: isAdmin(req) });
    }
    if (req.method === 'POST' && url.pathname === '/api/login') {
      if (!ipAllowed(ip)) return sendJson(res, 403, { error: '当前 IP 不在管理员白名单内，无法登录后台' });
      const now = Date.now();
      const lockKey = sha(ip);
      let lock = db.loginLocks[lockKey];
      if (lock && lock.lockedUntil > now) {
        const retryAfterSeconds = Math.ceil((lock.lockedUntil - now) / 1000);
        return sendJson(res, 429, {
          error: `密码错误次数过多，该 IP 已锁定，请 ${Math.ceil(retryAfterSeconds / 60)} 分钟后再试`,
          retryAfterSeconds
        }, { 'Retry-After': String(retryAfterSeconds) });
      }
      if (lock && lock.lockedUntil && lock.lockedUntil <= now) {
        delete db.loginLocks[lockKey];
        lock = null;
        save();
      }
      const body = await readJson(req);
      if (!safeEqual(clean(body.password, 200), ADMIN_PASSWORD)) {
        lock = lock || { fails: 0, lockedUntil: 0, lastFailAt: 0 };
        lock.fails += 1;
        lock.lastFailAt = now;
        if (lock.fails >= LOGIN_MAX_FAILS) lock.lockedUntil = now + LOGIN_LOCK_MS;
        db.loginLocks[lockKey] = lock;
        save();
        if (lock.lockedUntil > now) {
          const retryAfterSeconds = Math.ceil((lock.lockedUntil - now) / 1000);
          return sendJson(res, 429, {
            error: `密码错误次数过多，该 IP 已锁定，请 ${LOGIN_LOCK_MINUTES} 分钟后再试`,
            retryAfterSeconds
          }, { 'Retry-After': String(retryAfterSeconds) });
        }
        return sendJson(res, 401, { error: `密码不对，还可尝试 ${LOGIN_MAX_FAILS - lock.fails} 次` });
      }
      if (db.loginLocks[lockKey]) {
        delete db.loginLocks[lockKey];
        save();
      }
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, Date.now() + SESSION_MS);
      const cookie = `nav_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MS / 1000}${COOKIE_SECURE ? '; Secure' : ''}`;
      return sendJson(res, 200, { ok: true, admin: true }, { 'Set-Cookie': cookie });
    }
    if (req.method === 'POST' && url.pathname === '/api/logout') {
      const token = parseCookies(req).nav_session;
      if (token) sessions.delete(token);
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'nav_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' });
    }

    if (req.method === 'GET' && url.pathname === '/api/site') {
      return sendJson(res, 200, publicSite());
    }
    if (req.method === 'POST' && url.pathname === '/api/visit') {
      if (rateLimited('visit:' + ip, 60, 60 * 1000)) return sendJson(res, 429, { error: '访问太频繁' });
      const body = await readJson(req).catch(() => ({}));
      const visitorId = clean(body.visitorId, 80);
      const day = shanghaiDay();
      if (!db.stats.days[day]) db.stats.days[day] = { pv: 0, visitors: [] };
      const rec = db.stats.days[day];
      rec.pv += 1;
      if (visitorId) {
        const vh = sha(visitorId);
        if (!rec.visitors.includes(vh) && rec.visitors.length < 20000) rec.visitors.push(vh);
      }
      if (!Array.isArray(db.stats.recent)) db.stats.recent = [];
      db.stats.recent.unshift({ time: Date.now(), ip: normalizeIp(ip), ua: String(req.headers['user-agent'] || '').slice(0, 160) });
      db.stats.recent = db.stats.recent.slice(0, 200);
      // 只保留最近 400 天
      const keys = Object.keys(db.stats.days).sort();
      while (keys.length > 400) delete db.stats.days[keys.shift()];
      save();
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/stats') {
      if (!isAdmin(req)) return sendJson(res, 403, { error: '只有管理员能看数据统计' });
      return sendJson(res, 200, publicStats());
    }
    if (req.method === 'PUT' && url.pathname === '/api/profile') {
      if (!isAdmin(req)) return sendJson(res, 403, { error: '只有管理员能修改网站名字' });
      const body = await readJson(req);
      const profile = {
        siteName: clean(body.siteName, 40),
        ownerName: clean(body.ownerName, 40),
        ownerTagline: clean(body.ownerTagline, 100),
        heroTitle: clean(body.heroTitle, 80)
      };
      if (!profile.siteName || !profile.ownerName) return sendJson(res, 400, { error: '网站名字和站长名字都要填' });
      db.profile = profile; save();
      return sendJson(res, 200, { profile: db.profile });
    }
    if (req.method === 'PUT' && url.pathname === '/api/notice') {
      if (!isAdmin(req)) return sendJson(res, 403, { error: '只有管理员能修改公告' });
      const body = await readJson(req);
      const title = clean(body.title, 60);
      const text = clean(body.body, 1000);
      if (!title || !text) return sendJson(res, 400, { error: '公告标题和内容都要填' });
      db.notice = { title, body: text }; save();
      return sendJson(res, 200, { notice: db.notice });
    }
    if (req.method === 'POST' && url.pathname === '/api/quotes') {
      if (!isAdmin(req)) return sendJson(res, 403, { error: '只有管理员能添加一言' });
      const body = await readJson(req);
      const text = clean(body.text, 200), from = clean(body.from, 60) || '佚名';
      if (!text) return sendJson(res, 400, { error: '一言内容不能为空' });
      if (db.quotes.length >= 200) return sendJson(res, 400, { error: '一言最多保存 200 条' });
      const quote = { id: crypto.randomUUID(), text, from };
      db.quotes.push(quote); save();
      return sendJson(res, 201, { quote, quotes: db.quotes });
    }
    const quoteMatch = url.pathname.match(/^\/api\/quotes\/(.+)$/);
    if (req.method === 'PUT' && quoteMatch) {
      if (!isAdmin(req)) return sendJson(res, 403, { error: '只有管理员能修改一言' });
      const id = decodeURIComponent(quoteMatch[1]);
      const quote = db.quotes.find(q => String(q.id) === id);
      if (!quote) return sendJson(res, 404, { error: '一言不存在' });
      const body = await readJson(req);
      const text = clean(body.text, 200), from = clean(body.from, 60) || '佚名';
      if (!text) return sendJson(res, 400, { error: '一言内容不能为空' });
      quote.text = text; quote.from = from; save();
      return sendJson(res, 200, { quote, quotes: db.quotes });
    }
    if (req.method === 'DELETE' && quoteMatch) {
      if (!isAdmin(req)) return sendJson(res, 403, { error: '只有管理员能删除一言' });
      if (db.quotes.length <= 1) return sendJson(res, 400, { error: '至少保留一条一言' });
      const id = decodeURIComponent(quoteMatch[1]);
      const before = db.quotes.length;
      db.quotes = db.quotes.filter(q => String(q.id) !== id);
      if (db.quotes.length === before) return sendJson(res, 404, { error: '一言不存在' });
      save();
      return sendJson(res, 200, { ok: true, quotes: db.quotes });
    }
    if (req.method === 'GET' && url.pathname === '/api/background') {
      const file = backgroundPath();
      if (!file || !fs.existsSync(file)) return sendJson(res, 404, { error: '尚未上传自定义背景' });
      const data = fs.readFileSync(file);
      res.writeHead(200, {
        'Content-Type': db.background.mime,
        'Content-Length': data.length,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.end(data);
    }
    if (req.method === 'POST' && url.pathname === '/api/background') {
      if (!isAdmin(req)) return sendJson(res, 403, { error: '只有管理员能更换背景图' });
      let data;
      try { data = await readRaw(req, MAX_BACKGROUND_BYTES); }
      catch (e) {
        if (e.code === 'TOO_LARGE') return sendJson(res, 413, { error: '背景图不能超过 8MB' });
        throw e;
      }
      const image = detectImage(data);
      if (!image) return sendJson(res, 400, { error: '只支持 JPG、PNG、WebP 图片' });
      fs.mkdirSync(BACKGROUND_DIR, { recursive: true });
      const filename = `background.${image.ext}`;
      const target = path.join(BACKGROUND_DIR, filename);
      const tmp = target + '.tmp';
      fs.writeFileSync(tmp, data);
      fs.renameSync(tmp, target);
      const old = db.background;
      db.background = { file: filename, mime: image.mime, updatedAt: Date.now() };
      save();
      if (old && old.file !== filename) {
        try { fs.unlinkSync(path.join(BACKGROUND_DIR, path.basename(old.file))); } catch {}
      }
      return sendJson(res, 201, { ok: true, backgroundUrl: publicSite().backgroundUrl });
    }
    if (req.method === 'DELETE' && url.pathname === '/api/background') {
      if (!isAdmin(req)) return sendJson(res, 403, { error: '只有管理员能恢复默认背景' });
      const file = backgroundPath();
      db.background = null; save();
      if (file) { try { fs.unlinkSync(file); } catch {} }
      return sendJson(res, 200, { ok: true, backgroundUrl: null });
    }

    if (req.method === 'GET' && url.pathname === '/api/links') {
      return sendJson(res, 200, { links: db.links, hidden: Array.isArray(db.hiddenLinks) ? db.hiddenLinks : [] });
    }
    if (req.method === 'POST' && url.pathname === '/api/links') {
      if (!isAdmin(req)) return sendJson(res, 403, { error: '只有管理员能添加链接' });
      const body = await readJson(req);
      const n = clean(body.n, 60), u = clean(body.u, 500), d = clean(body.d, 80) || '管理员添加', c = clean(body.c, 40);
      let parsed;
      try { parsed = new URL(u); } catch { return sendJson(res, 400, { error: '网址格式不对' }); }
      if (!n || !c || !['http:', 'https:'].includes(parsed.protocol)) return sendJson(res, 400, { error: '名称、分类和 http/https 网址都要填对' });
      if (db.links.some(x => x.u === u)) return sendJson(res, 409, { error: '这个链接已经添加过了' });
      const link = { id: crypto.randomUUID(), n, u, d, c, time: Date.now() };
      db.links.push(link); save();
      return sendJson(res, 201, { link });
    }
    if (req.method === 'POST' && url.pathname === '/api/hide-link') {
      if (!isAdmin(req)) return sendJson(res, 403, { error: '只有管理员能删除链接' });
      const body = await readJson(req);
      const u = clean(body.u, 500);
      if (!u) return sendJson(res, 400, { error: '缺少网址' });
      if (!Array.isArray(db.hiddenLinks)) db.hiddenLinks = [];
      if (!db.hiddenLinks.includes(u)) db.hiddenLinks.push(u);
      save();
      return sendJson(res, 200, { ok: true });
    }
    const linkDel = url.pathname.match(/^\/api\/links\/(.+)$/);
    if (req.method === 'DELETE' && linkDel) {
      if (!isAdmin(req)) return sendJson(res, 403, { error: '只有管理员能删除链接' });
      const id = decodeURIComponent(linkDel[1]);
      const before = db.links.length;
      db.links = db.links.filter(x => String(x.id) !== id);
      if (db.links.length === before) return sendJson(res, 404, { error: '链接不存在' });
      save();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && url.pathname === '/api/comments') {
      const voterId = clean(url.searchParams.get('voterId'), 100);
      const voterHash = voterId ? sha(voterId) : '';
      return sendJson(res, 200, { comments: db.comments.map(c => publicComment(c, voterHash)) });
    }
    if (req.method === 'POST' && url.pathname === '/api/comments') {
      if (rateLimited('comment:' + ip, 10, 10 * 60 * 1000)) return sendJson(res, 429, { error: '留言太频繁，稍后再试' });
      const body = await readJson(req);
      const name = clean(body.name, 24) || '访客';
      const text = clean(body.text, 500);
      if (!text) return sendJson(res, 400, { error: '先写点内容再发布' });
      const comment = { id: crypto.randomUUID(), name, text, time: Date.now(), likes: [] };
      db.comments.unshift(comment);
      if (db.comments.length > 1000) db.comments.length = 1000;
      save();
      return sendJson(res, 201, { comment: publicComment(comment, '') });
    }
    const likeMatch = url.pathname.match(/^\/api\/comments\/(.+)\/like$/);
    if (req.method === 'POST' && likeMatch) {
      if (rateLimited('like:' + ip, 60, 10 * 60 * 1000)) return sendJson(res, 429, { error: '点赞太频繁，稍后再试' });
      const body = await readJson(req);
      const voterId = clean(body.voterId, 100);
      if (voterId.length < 8) return sendJson(res, 400, { error: '缺少浏览器标识' });
      const id = decodeURIComponent(likeMatch[1]);
      const comment = db.comments.find(c => String(c.id) === id);
      if (!comment) return sendJson(res, 404, { error: '留言不存在' });
      if (!Array.isArray(comment.likes)) comment.likes = [];
      const voterHash = sha(voterId);
      const idx = comment.likes.indexOf(voterHash);
      let liked;
      if (idx >= 0) { comment.likes.splice(idx, 1); liked = false; } // 再点一次取消，防重复计数
      else { comment.likes.push(voterHash); liked = true; }
      save();
      return sendJson(res, 200, { ok: true, likes: comment.likes.length, liked });
    }
    const commentDel = url.pathname.match(/^\/api\/comments\/(.+)$/);
    if (req.method === 'DELETE' && commentDel) {
      if (!isAdmin(req)) return sendJson(res, 403, { error: '只有管理员能删除留言' });
      const id = decodeURIComponent(commentDel[1]);
      const before = db.comments.length;
      db.comments = db.comments.filter(c => String(c.id) !== id);
      if (db.comments.length === before) return sendJson(res, 404, { error: '留言不存在' });
      save();
      return sendJson(res, 200, { ok: true });
    }


    if (req.method === 'GET' && url.pathname === '/api/gallery') {
      const voterId = clean(url.searchParams.get('voterId'), 100);
      const voterHash = voterId ? sha(voterId) : '';
      return sendJson(res, 200, { gallery: db.gallery.map(g => publicGallery(g, voterHash)) });
    }
    const galleryImage = url.pathname.match(/^\/api\/gallery\/(.+)\/image$/);
    if (req.method === 'GET' && galleryImage) {
      const id = decodeURIComponent(galleryImage[1]);
      const item = db.gallery.find(g => String(g.id) === id);
      const file = item ? path.join(BACKGROUND_DIR, path.basename(item.file)) : null;
      if (!item || !fs.existsSync(file)) return sendJson(res, 404, { error: '图片不存在' });
      const data = fs.readFileSync(file);
      res.writeHead(200, {
        'Content-Type': item.mime,
        'Content-Length': data.length,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.end(data);
    }
    if (req.method === 'POST' && url.pathname === '/api/gallery') {
      if (!isAdmin(req)) return sendJson(res, 403, { error: '只有管理员能分享图片' });
      if (rateLimited('gallery-upload:' + ip, 30, 60 * 60 * 1000)) return sendJson(res, 429, { error: '上传太频繁，稍后再试' });
      const title = clean(url.searchParams.get('title'), 80);
      const desc = clean(url.searchParams.get('desc'), 500);
      if (db.gallery.length >= 200) return sendJson(res, 400, { error: '分享图片最多保存 200 张' });
      let data;
      try { data = await readRaw(req, MAX_GALLERY_BYTES); }
      catch (e) {
        if (e.code === 'TOO_LARGE') return sendJson(res, 413, { error: '分享图片不能超过 12MB' });
        throw e;
      }
      const image = detectImage(data);
      if (!image) return sendJson(res, 400, { error: '只支持 JPG、PNG、WebP 图片' });
      const id = crypto.randomUUID();
      const filename = `gallery-${id}.${image.ext}`;
      fs.mkdirSync(BACKGROUND_DIR, { recursive: true });
      const target = path.join(BACKGROUND_DIR, filename);
      fs.writeFileSync(target + '.tmp', data);
      fs.renameSync(target + '.tmp', target);
      const item = { id, title, desc, file: filename, mime: image.mime, time: Date.now(), likes: [] };
      db.gallery.unshift(item); save();
      return sendJson(res, 201, { item: publicGallery(item, '') });
    }
    const galleryLike = url.pathname.match(/^\/api\/gallery\/(.+)\/like$/);
    if (req.method === 'POST' && galleryLike) {
      if (rateLimited('gallery-like:' + ip, 60, 10 * 60 * 1000)) return sendJson(res, 429, { error: '点赞太频繁，稍后再试' });
      const body = await readJson(req);
      const voterId = clean(body.voterId, 100);
      if (voterId.length < 8) return sendJson(res, 400, { error: '缺少浏览器标识' });
      const id = decodeURIComponent(galleryLike[1]);
      const item = db.gallery.find(g => String(g.id) === id);
      if (!item) return sendJson(res, 404, { error: '图片不存在' });
      if (!Array.isArray(item.likes)) item.likes = [];
      const voterHash = sha(voterId);
      const idx = item.likes.indexOf(voterHash);
      let liked;
      if (idx >= 0) { item.likes.splice(idx, 1); liked = false; }
      else { item.likes.push(voterHash); liked = true; }
      save();
      return sendJson(res, 200, { ok: true, likes: item.likes.length, liked });
    }
    const galleryEdit = url.pathname.match(/^\/api\/gallery\/([^/]+)$/);
    if (req.method === 'PUT' && galleryEdit) {
      if (!isAdmin(req)) return sendJson(res, 403, { error: '只有管理员能编辑分享图片' });
      const id = decodeURIComponent(galleryEdit[1]);
      const item = db.gallery.find(g => String(g.id) === id);
      if (!item) return sendJson(res, 404, { error: '图片不存在' });
      const body = await readJson(req);
      if (body.title !== undefined) item.title = clean(body.title, 80);
      if (body.desc !== undefined) item.desc = clean(body.desc, 500);
      if (body.time !== undefined && body.time !== '') {
        const t = new Date(body.time).getTime();
        if (!Number.isFinite(t)) return sendJson(res, 400, { error: '日期格式不对' });
        item.time = t;
      }
      db.gallery.sort((a, b) => (b.time || 0) - (a.time || 0));
      save();
      return sendJson(res, 200, { item: publicGallery(item, '') });
    }
    const galleryDel = url.pathname.match(/^\/api\/gallery\/(.+)$/);
    if (req.method === 'DELETE' && galleryDel) {
      if (!isAdmin(req)) return sendJson(res, 403, { error: '只有管理员能删除分享图片' });
      const id = decodeURIComponent(galleryDel[1]);
      const item = db.gallery.find(g => String(g.id) === id);
      if (!item) return sendJson(res, 404, { error: '图片不存在' });
      db.gallery = db.gallery.filter(g => String(g.id) !== id);
      save();
      try { fs.unlinkSync(path.join(BACKGROUND_DIR, path.basename(item.file))); } catch {}
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 404, { error: 'not found' });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: '服务器出错' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`导航站已启动：http://${HOST}:${PORT}  数据文件：${DATA_FILE}  管理员 IP 白名单：${ADMIN_IP_WHITELIST ? ADMIN_IP_WHITELIST.length + ' 条' : '未设置（不限制）'}`);
});
