import { beginLogin, finishLogin, ownerRequest } from '../owner-access.mjs';
import { homepageOrigin, workerOrigin } from '../config.mjs';

const api = location.origin;
const sessionKey = 'homepage.visits.owner';
const verifierKey = sessionKey + '.verifier';
const browserLinkKey = sessionKey + '.browser-link';
const el = id => document.getElementById(id);
const time = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});
const regionNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames('zh-CN', { type: 'region' }) : null;
let auth;
let next = null;
let generation = 0;

function signedOut(message) {
  ++generation;
  auth = null;
  try {
    sessionStorage.removeItem(sessionKey);
    sessionStorage.removeItem(browserLinkKey);
  } catch {}
  el('report').hidden = el('sign-out').hidden = true;
  el('sign-in').hidden = false;
  el('counts').replaceChildren();
  el('visits').replaceChildren();
  el('browser-status').textContent = '';
  el('status').textContent = message;
}

function row(values, heading = false) {
  const tr = document.createElement('tr');
  values.forEach((value, index) => {
    const cell = document.createElement(heading && index === 0 ? 'th' : 'td');
    if (cell.tagName === 'TH') cell.scope = 'row';
    cell.textContent = value;
    tr.append(cell);
  });
  return tr;
}

function formatLocation(location) {
  if (!location) return '—';
  const { country, region, city } = location;
  const countryName = country && (regionNames?.of(country) ?? country);
  return [...new Set([countryName, region, city].filter(Boolean))].join(' · ') || '—';
}

function formatDuration(ms) {
  if (!Number.isFinite(ms)) return '—';
  if (ms < 1000) return '不足 1 秒';
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return [minutes >= 60 && `${Math.floor(minutes / 60)} 小时`,
    minutes % 60 > 0 && `${minutes % 60} 分`, `${seconds % 60} 秒`].filter(Boolean).join(' ');
}

function beginBrowserLink(owner) {
  try {
    const challenge = crypto.randomUUID();
    sessionStorage.setItem(browserLinkKey, JSON.stringify({ challenge, owner, expires: Date.now() + 120_000 }));
    const target = new URL('/', homepageOrigin);
    target.hash = new URLSearchParams({ visitBrowser: challenge }).toString();
    location.assign(target.href);
  } catch { el('browser-status').textContent = '无法保存浏览器标记，请检查浏览器存储设置。'; }
}

async function finishBrowserLink() {
  const params = new URLSearchParams(location.hash.slice(1));
  if (!params.has('visitBrowser')) return;
  history.replaceState(history.state, '', location.pathname + location.search);
  const pending = JSON.parse(sessionStorage.getItem(browserLinkKey));
  sessionStorage.removeItem(browserLinkKey);
  if (!pending || pending.challenge !== params.get('visitBrowser') || pending.expires <= Date.now()) {
    el('browser-status').textContent = '浏览器标记请求已过期，请重试。';
    return;
  }
  const browserId = params.get('browserId');
  if (!browserId) {
    el('browser-status').textContent = '无法读取主页的浏览器标识，请检查浏览器存储或隐私设置。';
    return;
  }
  try {
    await ownerRequest(api, '/api/visits/owner-browser', auth, { browserId, owner: pending.owner });
    el('browser-status').textContent = pending.owner ? '此浏览器的访问已标记为本人。' : '已取消此浏览器的本人标记。';
  } catch { el('browser-status').textContent = '更新浏览器标记失败，请重试。'; }
}

async function load(append = false) {
  const version = ++generation;
  const query = new URLSearchParams({ visitor: el('visitor-filter').value });
  if (append) query.set('before', next);
  else {
    el('visits').replaceChildren();
    el('more').hidden = el('empty').hidden = true;
    next = null;
  }
  el('refresh').disabled = el('more').disabled = true;
  el('status').textContent = '正在读取记录…';
  try {
    const data = await ownerRequest(api, '/api/visits/report?' + query, auth);
    if (version !== generation) return;
    el('counts').replaceChildren(...[['今日', data.today], ['累计', data.total]].map(([label, m]) =>
      row([label, m.visitors, m.views, m.enViews, m.zhViews], true)));
    for (const visit of data.visits) {
      const network = [visit.network, visit.asn && `AS${visit.asn}`].filter(Boolean).join(' · ');
      const entry = row([time.format(visit.time * 1000), visit.page === '/' ? '英文首页' : '中文首页',
        visit.owner ? '本人' : '其他访客', visit.ip ?? '暂未取得', formatLocation(visit.location),
        network || '—', formatDuration(visit.visibleMs)]);
      entry.classList.toggle('owner-visit', visit.owner);
      el('visits').append(entry);
    }
    next = data.next;
    el('more').hidden = next === null;
    el('empty').hidden = el('visits').children.length > 0;
    el('empty').textContent = query.get('visitor') === 'all' ? '最近 7 天还没有访问记录。' : '最近 7 天没有符合筛选条件的访问记录。';
    el('report').hidden = false;
    el('status').textContent = '已登录 · ' + auth.login;
  } catch (error) {
    if (version !== generation) return;
    if (error.status === 401 || error.status === 403) signedOut('请使用主页所有者的 GitHub 账号登录。');
    else {
      el('status').textContent = '读取失败，请刷新重试。';
      // Keep the retry control available even when the first request fails.
      el('report').hidden = false;
    }
  } finally {
    if (version === generation) el('refresh').disabled = el('more').disabled = false;
  }
}

async function start() {
  try {
    const exchanged = await finishLogin(api, verifierKey);
    if (exchanged) sessionStorage.setItem(sessionKey, JSON.stringify(exchanged));
    auth = exchanged ?? JSON.parse(sessionStorage.getItem(sessionKey));
    if (!auth?.token || auth.expires <= Date.now() / 1000) {
      signedOut('请使用主页所有者的 GitHub 账号登录。');
      return;
    }
    el('sign-in').hidden = true;
    el('sign-out').hidden = false;
    await finishBrowserLink();
    await load();
  } catch (error) { signedOut(error.message); }
}

el('sign-in').onclick = () => beginLogin(api, verifierKey).catch(() => signedOut('请启用浏览器存储后重试。'));
el('mark-browser').onclick = () => beginBrowserLink(true);
el('unmark-browser').onclick = () => beginBrowserLink(false);
el('visitor-filter').onchange = () => load();
el('refresh').onclick = () => load();
el('more').onclick = () => load(true);
el('sign-out').onclick = async () => {
  try { await ownerRequest(api, '/logout', auth, {}); }
  catch (error) {
    if (error.status !== 401) { el('status').textContent = '退出失败，请联网重试。'; return; }
  }
  signedOut('已退出登录。');
};
if (location.hostname.endsWith('.github.io')) {
  location.replace(new URL('/visitors/', workerOrigin));
} else {
  start();
  window.addEventListener('pagehide', () => {
    ++generation;
    el('report').hidden = true;
    el('counts').replaceChildren();
    el('visits').replaceChildren();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) start(); });
}
