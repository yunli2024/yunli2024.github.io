import { beginLogin, finishLogin, ownerRequest } from '../owner-access.mjs';
import { workerOrigin } from '../config.mjs';

const api = location.origin;
const sessionKey = 'homepage.visits.owner';
const verifierKey = sessionKey + '.verifier';
const el = id => document.getElementById(id);
const time = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});
let auth;
let next = null;
let generation = 0;

function signedOut(message) {
  ++generation;
  auth = null;
  try { sessionStorage.removeItem(sessionKey); } catch {}
  el('report').hidden = el('sign-out').hidden = true;
  el('sign-in').hidden = false;
  el('counts').replaceChildren();
  el('visits').replaceChildren();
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

async function load(append = false) {
  const version = ++generation;
  el('refresh').disabled = el('more').disabled = true;
  el('status').textContent = '正在读取记录…';
  try {
    const data = await ownerRequest(api, '/api/visits/report' + (append ? '?before=' + next : ''), auth);
    if (version !== generation) return;
    el('counts').replaceChildren(...[['今日', data.today], ['累计', data.total]].map(([label, m]) =>
      row([label, m.visitors, m.views, m.enViews, m.zhViews], true)));
    if (!append) el('visits').replaceChildren();
    for (const visit of data.visits) {
      el('visits').append(row([time.format(visit.time * 1000), visit.page === '/' ? '英文首页' : '中文首页', visit.ip ?? '暂未取得']));
    }
    next = data.next;
    el('more').hidden = next === null;
    el('empty').hidden = el('visits').children.length > 0;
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
    await load();
  } catch (error) { signedOut(error.message); }
}

el('sign-in').onclick = () => beginLogin(api, verifierKey).catch(() => signedOut('请启用浏览器存储后重试。'));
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
