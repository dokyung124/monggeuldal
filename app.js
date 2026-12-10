// 몽글달 — 화면과 동작
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY, VAPID_PUBLIC_KEY } from './config.js';
import * as L from './logic.js';

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $app = document.getElementById('app');
const $toast = document.getElementById('toast');

const S = {
  user: null,
  profile: null,
  view: 'loading',
  authMode: 'login',
  periods: [],     // 지금 보고 있는 캘린더의 기록
  ownerId: null,   // 짝꿍 화면: 기록하는 사람
  ownerName: '',
  partners: [],    // 기록하는 사람 화면: 연결된 짝꿍들
  month: null,     // 캘린더에 보이는 달 { y, m }
  rec: null,       // 기록하기 화면 상태
  edit: null,      // 기록 고치기 화면 상태
  invite: null,    // 만든 초대 코드
  pushOn: false,
  busy: false,
  homeSel: null,   // 홈 캘린더에서 고른 날 (+ 버튼 표시)
};

// ---------- 그림 ----------
function moon(size = 40, { sleepy = false, star = '#FF9DB5', cheek = '#FFB3C6' } = {}) {
  const eyes = sleepy
    ? '<path d="M22 32q3-3 6 0M36 32q3-3 6 0" fill="none" stroke="#4A2333" stroke-width="2.2" stroke-linecap="round"/>'
    : '<circle cx="25" cy="32" r="2.6" fill="#4A2333"/><circle cx="39" cy="32" r="2.6" fill="#4A2333"/>';
  const sparkle = star ? `<path d="M11 8l1.8 4.2L17 14l-4.2 1.8L11 20l-1.8-4.2L5 14l4.2-1.8z" fill="${star}"/>` : '';
  return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="34" r="24" fill="#FFE7A8"/><circle cx="20" cy="39" r="4.5" fill="${cheek}"/><circle cx="44" cy="39" r="4.5" fill="${cheek}"/>${eyes}<path d="M28.5 39.5q3.5 3.5 7 0" fill="none" stroke="#4A2333" stroke-width="2.2" stroke-linecap="round"/>${sparkle}</svg>`;
}
const ic = (d, w = 20, sw = 2.4, color = 'currentColor') =>
  `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  left: ic('<path d="M15 18l-6-6 6-6"/>'),
  right: ic('<path d="M9 18l6-6-6-6"/>'),
  heart: ic('<path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z"/>', 22, 2),
  plus: ic('<path d="M12 5v14M5 12h14"/>', 20, 2.6),
  chart: ic('<path d="M3 17l5-6 4 3 4-7 5 5"/>', 22, 2, '#E46A8A'),
  bell: ic('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>', 20, 2, '#B03A5B'),
  eye: ic('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', 15, 2.2),
  ok: ic('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 16, 3, '#2E7D5B'),
  no: ic('<path d="M6 6l12 12M18 6L6 18"/>', 14, 3, '#8A6170'),
};

// ---------- 도우미 ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let toastTimer;
function toast(msg) {
  $toast.textContent = msg;
  $toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $toast.classList.remove('show'), 2600);
}
function thisMonth() {
  const n = new Date();
  return { y: n.getFullYear(), m: n.getMonth() };
}
function shiftMonth(mo, d) {
  const t = new Date(Date.UTC(mo.y, mo.m + d, 1));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() };
}
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function go(view) {
  S.view = view;
  render();
  if (view === 'home') scrollToMonth(thisMonth(), false);
  else window.scrollTo(0, 0);
}
function scrollToMonth(mo, smooth = true) {
  const el = document.getElementById(`m-${mo.y}-${mo.m}`);
  const head = document.querySelector('.home-head');
  if (!el) return window.scrollTo(0, 0);
  const y = el.getBoundingClientRect().top + window.scrollY - (head ? head.offsetHeight : 0) + 1;
  window.scrollTo({ top: Math.max(0, y), behavior: smooth ? 'smooth' : 'auto' });
}

// ---------- 캘린더 ----------
// 일반 캘린더처럼 날짜 숫자가 위, 그날 막대는 숫자 아래에 이어져요
//  지나간 날 진하게 · 예상 끝나는 날까지 흐리게 · 다음 예정은 점선
function calendar(mo, { marks, pick = null, selected = null, range = null }) {
  const t = L.todayKey();
  const first = new Date(Date.UTC(mo.y, mo.m, 1)).getUTCDay();
  const days = new Date(Date.UTC(mo.y, mo.m + 1, 0)).getUTCDate();
  const inRange = (k) => range && k >= range[0] && k <= range[1];
  const info = (k) => (inRange(k) ? { kind: k <= t ? 'past' : 'soon', gid: 'sel' } : marks.get(k));
  const names = { past: '그날', soon: '남은 예상', pred: '다음 예정' };
  let cells = '';
  for (let i = 0; i < first; i++) cells += '<div class="c e"></div>';
  for (let n = 1; n <= days; n++) {
    const k = L.keyOf(mo.y, mo.m, n);
    const wd = (first + n - 1) % 7;
    const mk = info(k);
    let cc = 'c';
    if (mk) {
      const startsHere = wd === 0 || n === 1 || info(L.addDays(k, -1))?.gid !== mk.gid;
      const endsHere = wd === 6 || n === days || info(L.addDays(k, 1))?.gid !== mk.gid;
      cc += ` bar ${mk.kind}${startsHere ? ' l' : ''}${endsHere ? ' r' : ''}`;
    }
    if (wd === 0) cc += ' sun';
    let dc = 'd';
    if (selected === k) dc += ' s';
    else if (k === t) dc += ' t';
    const label = `${L.fmt(k)}${mk ? ` · ${names[mk.kind]}` : ''}${k === t ? ' · 오늘' : ''}`;
    const inner = `<span class="${dc}">${n}</span>`;
    cells += pick
      ? `<button class="${cc}" data-act="${pick}" data-k="${k}" aria-label="${label}" aria-pressed="${selected === k}">${inner}</button>`
      : `<div class="${cc}" aria-label="${label}">${inner}</div>`;
  }
  return `
    <div class="card cal">
      <div class="cal-head">
        <button class="nav" data-act="month" data-d="-1" aria-label="이전 달">${I.left}</button>
        <h2>${mo.y}년 ${mo.m + 1}월</h2>
        <button class="nav" data-act="month" data-d="1" aria-label="다음 달">${I.right}</button>
      </div>
      <div class="wk"><span>일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span>토</span></div>
      <div class="grid">${cells}</div>
    </div>`;
}

function ddayInner(st, { showAvg }) {
  if (!st.last) {
    return `<div><div class="small">아직 기록이 없어요</div><div class="big" style="font-size:26px;margin:4px 0">첫 기록을 남겨요</div><div class="small">두 번 기록하면 예정일을 알려드려요</div></div>`;
  }
  if (st.ongoing) {
    return `<div><div class="small">지금은</div><div class="big">그날 ${st.ongoing.day}일째</div><div class="small">${L.fmt(st.ongoing.end)}까지 예정</div></div>`;
  }
  const d = st.dday;
  const big = d > 0 ? `D-${d}` : d === 0 ? 'D-DAY' : `D+${-d}`;
  const avg = showAvg ? `<div class="small">평균 ${st.cyc}일 주기 · ${st.dur}일 동안</div>` : '';
  return `<div><div class="small">다음 그날까지</div><div class="big">${big}</div><div class="small">${L.fmt(st.next)} 예정</div>${avg}</div>`;
}

// ---------- 화면: 로그인 ----------
function viewAuth() {
  const signup = S.authMode === 'signup';
  return `
    <div class="hero">${moon(88)}<h1>몽글달</h1><p>우리 둘만의 몽글몽글 달력</p></div>
    <div class="seg" role="group" aria-label="로그인 또는 가입">
      <button type="button" data-act="auth-mode" data-m="login" aria-pressed="${!signup}">로그인</button>
      <button type="button" data-act="auth-mode" data-m="signup" aria-pressed="${signup}">처음이에요</button>
    </div>
    <form data-form="auth" class="card" style="display:flex;flex-direction:column;gap:12px" novalidate>
      ${signup ? `<div class="field"><label for="nick">별명</label><input id="nick" name="nick" maxlength="12" autocomplete="nickname" required></div>` : ''}
      <div class="field"><label for="email">이메일</label><input id="email" name="email" type="email" autocomplete="email" required></div>
      <div class="field"><label for="pw">비밀번호${signup ? ' (6자 이상)' : ''}</label><input id="pw" name="pw" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" minlength="6" required></div>
      <div class="err" id="auth-err"></div>
      <button class="btn" type="submit">${signup ? '가입하고 시작하기' : '로그인'}</button>
    </form>`;
}

// ---------- 화면: 역할 고르기 ----------
function viewRole() {
  return `
    <div class="hero">${moon(76)}<h1>어떻게 쓸까요?</h1><p>나중에 바꾸기 어려우니 천천히 골라 주세요</p></div>
    <button class="choice" data-act="role" data-r="owner"><b>내 캘린더 쓰기</b><span>그날을 기록하고 짝꿍에게 알려줄게요</span></button>
    <button class="choice" data-act="role" data-r="partner"><b>짝꿍 캘린더 보기</b><span>초대 코드로 연결하고 알림을 받을게요</span></button>
    <div class="grow"></div>
    <button class="text-btn" data-act="logout">로그아웃</button>`;
}

// ---------- 화면: 홈 (기록하는 사람) ----------
// 맨 위 글자: 그날 중이면 'N일째', 아니면 다음 그날까지 'N일 전'
function statusText(st) {
  if (st.ongoing) return `${st.ongoing.day}일째`;
  if (st.next == null) return '첫 기록을 남겨요';
  if (st.dday > 0) return `${st.dday}일 전`;
  if (st.dday === 0) return '오늘 예정';
  return `${-st.dday}일 지남`;
}
const recordAt = (k) => S.periods.find((p) => k >= p.start_date && k <= p.end_date) || null;

// 홈 캘린더: 달이 아래로 이어지고, 주마다 가는 줄, 숫자 위 · 막대 아래
function monthList(marks, sel) {
  const t = L.todayKey();
  const now = thisMonth();
  const firstRec = S.periods[0]?.start_date;
  let from = shiftMonth(now, -3);
  if (firstRec) {
    const f = { y: L.fromKey(firstRec).getUTCFullYear(), m: L.fromKey(firstRec).getUTCMonth() };
    if (f.y * 12 + f.m < from.y * 12 + from.m) from = f;
    const oldest = shiftMonth(now, -24);
    if (from.y * 12 + from.m < oldest.y * 12 + oldest.m) from = oldest;
  }
  const to = shiftMonth(now, 6);
  const names = { past: '그날', soon: '남은 예상', pred: '다음 예정' };
  const labels = { past: '그날', soon: '그날', pred: '예정' };
  let html = '';
  for (let mo = from; mo.y * 12 + mo.m <= to.y * 12 + to.m; mo = shiftMonth(mo, 1)) {
    const first = new Date(Date.UTC(mo.y, mo.m, 1)).getUTCDay();
    const days = new Date(Date.UTC(mo.y, mo.m + 1, 0)).getUTCDate();
    const title = mo.y === now.y ? `${mo.m + 1}월` : `${mo.y}년 ${mo.m + 1}월`;
    let weeks = '';
    let cells = '';
    for (let i = 0; i < first; i++) cells += '<div class="mc e"></div>';
    for (let n = 1; n <= days; n++) {
      const k = L.keyOf(mo.y, mo.m, n);
      const wd = (first + n - 1) % 7;
      const mk = marks.get(k);
      let cc = 'mc';
      let lbl = '';
      if (mk) {
        const prev = marks.get(L.addDays(k, -1));
        const realStart = prev?.gid !== mk.gid;
        const startsHere = wd === 0 || n === 1 || realStart;
        const endsHere = wd === 6 || n === days || marks.get(L.addDays(k, 1))?.gid !== mk.gid;
        cc += ` bar ${mk.kind}${startsHere ? ' l' : ''}${endsHere ? ' r' : ''}`;
        if (realStart) lbl = `<span class="lbl">${labels[mk.kind]}</span>`;
      }
      if (wd === 0) cc += ' sun';
      let dc = 'num';
      if (sel === k) dc += ' s';
      else if (k === t) dc += ' t';
      const label = `${L.fmt(k)}${mk ? ` · ${names[mk.kind]}` : ''}${k === t ? ' · 오늘' : ''}`;
      cells += `<button class="${cc}" data-act="home-pick" data-k="${k}" aria-label="${label}" aria-pressed="${sel === k}"><span class="${dc}">${n}</span>${lbl}</button>`;
      if (wd === 6 || n === days) {
        weeks += `<div class="week">${cells}</div>`;
        cells = '';
      }
    }
    html += `<section class="month" id="m-${mo.y}-${mo.m}"><h2 class="m-title">${title}</h2>${weeks}</section>`;
  }
  return html;
}

function viewHome() {
  const st = L.computeStats(S.periods);
  const marks = L.dayMarks(S.periods, st.preds);
  const sel = S.homeSel;
  const selRec = sel ? recordAt(sel) : null;
  const plus = sel && !selRec
    ? `<button class="fab plus" data-act="quick-add" data-k="${sel}" aria-label="${L.fmt(sel)} 시작일로 기록하기" ${S.busy ? 'disabled' : ''}>${ic('<path d="M12 5v14M5 12h14"/>', 28, 2.6)}</button>`
    : '';
  const tip = sel
    ? `<div class="fab-tip">${selRec ? `${L.fmt(selRec.start_date, false)}–${L.fmt(selRec.end_date, false)} 기록 · 연필로 고쳐요` : `${L.fmt(sel)} · + 로 시작일 기록`}</div>`
    : '';
  return `
    <div class="home-head">
      <div class="top">
        <div class="brand">${moon(38)}<h1 class="status">${statusText(st)}</h1></div>
        <div class="head-btns">
          <button class="today-pill" data-act="to-today">${ic('<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v4h-4"/>', 16, 2.4)}오늘</button>
          <button class="icon-btn flat" data-act="go" data-v="stats" aria-label="주기 그래프">${I.chart}</button>
          <button class="icon-btn flat heart" data-act="go" data-v="connect" aria-label="짝꿍 연결">${I.heart}</button>
        </div>
      </div>
      <div class="wk2"><span>일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span>토</span></div>
    </div>
    <div class="months">${monthList(marks, sel)}</div>
    <div class="fabs">
      ${tip}
      <div class="fab-row">
        ${plus}
        <button class="fab" data-act="edit-open" aria-label="편집하기">${ic('<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>', 26, 2.2)}</button>
      </div>
    </div>`;
}

// ---------- 화면: 새로 기록하기 ----------
function openRec(mode, date = L.todayKey()) {
  S.rec = { mode, date, month: { y: L.fromKey(date).getUTCFullYear(), m: L.fromKey(date).getUTCMonth() }, notify: L.shouldNotify(date) };
  go('record');
}
function viewRecord() {
  const r = S.rec;
  const t = L.todayKey();
  let marks = L.dayMarks(S.periods, []);
  let rows = '';
  let range = null;
  let canSave = true;
  let note = '';
  const today = (k) => (k === t ? ' · 오늘' : '');
  if (r.mode === 'start') {
    const plan = L.planStart(S.periods, r.date);
    if (plan.error) {
      canSave = false;
      rows = `<div class="row"><span class="label">시작일</span><span class="val">${L.fmt(r.date)}</span></div><div class="row"><span class="err">${plan.error}</span></div>`;
    } else {
      range = [plan.start, plan.end];
      rows = `
        <div class="row"><span class="label">시작일</span><span class="val">${L.fmt(r.date)}${today(r.date)}</span></div>
        <div class="row"><span class="label">끝나는 날</span><span style="display:flex;align-items:center;gap:8px"><span class="val">${L.fmt(plan.end)}</span><span class="chip">자동</span></span></div>`;
    }
    note = r.date > t
      ? '앞으로의 날짜는 미리 적어 두는 기록이에요.<br>끝나는 날은 <b>6일째</b>로 자동으로 정해져요.'
      : S.partners.length
        ? '기록하면 짝꿍에게 <b>바로 알림</b>이 가요.<br>끝나는 날은 <b>6일째</b>로 자동으로 정해져요.'
        : '끝나는 날은 <b>6일째</b>로 자동으로 정해져요.<br>짝꿍을 연결하면 알림도 보낼 수 있어요.';
  } else {
    const plan = L.planEnd(S.periods, r.date);
    if (!plan.error) marks = L.dayMarks(S.periods.filter((p) => p.id !== plan.id), []);
    if (plan.error) {
      canSave = false;
      rows = `<div class="row"><span class="label">끝난 날</span><span class="val">${L.fmt(r.date)}</span></div><div class="row"><span class="err">${plan.error}</span></div>`;
    } else {
      range = [plan.start, plan.end];
      rows = `
        <div class="row"><span class="label">시작일</span><span class="val">${L.fmt(plan.start)}</span></div>
        <div class="row"><span class="label">끝난 날</span><span class="val">${L.fmt(r.date)}${today(r.date)}</span></div>`;
    }
    note = '자동으로 정해진 끝나는 날을 실제로 끝난 날로 고쳐요.';
  }
  const notifyBox = r.mode === 'start' && S.partners.length && canSave && r.date <= t
    ? `<label class="check"><input type="checkbox" data-act="notify" ${r.notify ? 'checked' : ''}>짝꿍에게 알림 보내기</label>`
    : '';
  return `
    <div class="back-row"><button class="icon-btn" data-act="go" data-v="home" aria-label="뒤로">${I.left}</button><h1>편집하기</h1></div>
    <div class="seg" role="group" aria-label="기록 종류">
      <button data-act="rec-mode" data-m="start" aria-pressed="${r.mode === 'start'}">시작했어요</button>
      <button data-act="rec-mode" data-m="end" aria-pressed="${r.mode === 'end'}">끝났어요</button>
    </div>
    ${calendar(r.month, { marks, pick: 'pick', selected: r.date, range })}
    <div class="row-card">${rows}</div>
    <div class="note">${moon(34, { star: '' })}<div>${note}</div></div>
    ${notifyBox}
    <div class="grow"></div>
    <button class="btn" data-act="save-rec" ${canSave && !S.busy ? '' : 'disabled'}>${S.busy ? '기록하는 중…' : '이 날로 기록할게요'}</button>`;
}

// ---------- 화면: 기록 고치기 (이미 기록된 날) ----------
function openEdit(rec, focus) {
  const field = focus && focus !== rec.start_date ? 'end' : 'start';
  S.edit = { id: rec.id, field, start: rec.start_date, end: rec.end_date, orig: { ...rec }, month: { y: L.fromKey(focus || rec.start_date).getUTCFullYear(), m: L.fromKey(focus || rec.start_date).getUTCMonth() } };
  go('edit');
}
function viewEdit() {
  const e = S.edit;
  const others = S.periods.filter((p) => p.id !== e.id);
  const marks = L.dayMarks(others, []);
  const plan = L.planEdit(S.periods, e.id, e.start, e.end);
  const changed = e.start !== e.orig.start_date || e.end !== e.orig.end_date;
  const days = L.diffDays(e.start, e.end) + 1;
  return `
    <div class="back-row"><button class="icon-btn" data-act="go" data-v="home" aria-label="뒤로">${I.left}</button><h1 style="flex-grow:1">기록 고치기</h1><button class="text-btn danger" data-act="edit-delete">지우기</button></div>
    <div class="seg" role="group" aria-label="고칠 날짜">
      <button data-act="edit-field" data-f="start" aria-pressed="${e.field === 'start'}">시작일</button>
      <button data-act="edit-field" data-f="end" aria-pressed="${e.field === 'end'}">끝난 날</button>
    </div>
    ${calendar(e.month, { marks, pick: 'edit-pick', selected: e.field === 'start' ? e.start : e.end, range: plan.error ? null : [e.start, e.end] })}
    <div class="row-card">
      <div class="row"><span class="label">시작일</span><span class="val">${L.fmt(e.start)}</span></div>
      <div class="row"><span class="label">끝난 날</span><span class="val">${L.fmt(e.end)}</span></div>
      ${plan.error ? `<div class="row"><span class="err">${plan.error}</span></div>` : `<div class="row"><span class="label">기간</span><span class="val">${days}일</span></div>`}
    </div>
    <div class="note">${moon(34, { star: '' })}<div>위에서 <b>${e.field === 'start' ? '시작일' : '끝난 날'}</b>을 고른 뒤, 캘린더에서 날짜를 누르면 바뀌어요.</div></div>
    <div class="grow"></div>
    <button class="btn" data-act="edit-save" ${!plan.error && changed && !S.busy ? '' : 'disabled'}>${S.busy ? '저장하는 중…' : '고친 대로 저장할게요'}</button>`;
}

// ---------- 화면: 짝꿍 연결 ----------
function viewConnect() {
  const inv = S.invite;
  const codeBlock = inv
    ? `<div class="code">${L.prettyCode(inv.code)}</div>
       <div class="two"><button class="btn small" data-act="copy-code">코드 복사</button><button class="btn small line" data-act="share-code">링크 보내기</button></div>
       <p class="desc">짝꿍이 몽글달에서 이 코드를 넣으면 연결돼요.<br>코드는 24시간 뒤에 사라져요.</p>`
    : `<p class="desc">초대 코드를 만들어 짝꿍에게 보내 주세요.</p>
       <button class="btn small" data-act="make-code" ${S.busy ? 'disabled' : ''}>초대 코드 만들기</button>`;
  const people = S.partners.length
    ? S.partners.map((p) => `
        <div class="person">
          <span class="avatar"><svg width="26" height="26" viewBox="0 0 24 24" fill="#C9B6F5" aria-hidden="true"><path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z"/></svg></span>
          <span class="who"><b>${esc(p.nickname || '짝꿍')}</b><span>보기 전용 · 알림 받기</span></span>
          <button class="text-btn danger" data-act="unlink-partner" data-id="${p.id}">연결 해제</button>
        </div>`).join('')
    : '<p class="desc" style="padding:10px 0">아직 연결된 짝꿍이 없어요</p>';
  return `
    <div class="back-row"><button class="icon-btn" data-act="go" data-v="home" aria-label="뒤로">${I.left}</button><h1>짝꿍 연결</h1></div>
    <h2 class="section-title">내 초대 코드</h2>
    <div class="card center">${codeBlock}</div>
    <h2 class="section-title">짝꿍이 할 수 있는 것</h2>
    <div class="row-card">
      <div class="can"><span class="ok">${I.ok}</span>캘린더 보기 (날짜·예정일만)</div>
      <div class="can"><span class="ok">${I.ok}</span>시작하면 바로 알림 받기</div>
      <div class="can off"><span class="no">${I.no}</span>기록 추가·수정·삭제</div>
    </div>
    <h2 class="section-title">연결된 짝꿍</h2>
    <div class="row-card">${people}</div>
    <div class="grow"></div>
    <p class="foot">${esc(S.profile?.nickname || '')} · ${esc(S.user?.email || '')}</p>
    <button class="text-btn" data-act="logout">로그아웃</button>`;
}

// ---------- 화면: 주기 그래프 ----------
function chartSVG(cycles, avg) {
  const W = 318, x0 = 34, x1 = 310, yTop = 22, yBot = 136;
  const lens = cycles.map((c) => c.len);
  let lo = Math.min(...lens, Math.floor(avg)) - 2;
  let hi = Math.max(...lens, Math.ceil(avg)) + 2;
  if (hi - lo < 6) {
    const mid = Math.round((hi + lo) / 2);
    lo = mid - 3;
    hi = mid + 3;
  }
  const y = (v) => yBot - ((v - lo) / (hi - lo)) * (yBot - yTop);
  const n = cycles.length;
  const x = (i) => (n > 1 ? x0 + 16 + (i * (x1 - x0 - 32)) / (n - 1) : (x0 + x1) / 2);
  const ticks = [...new Set([Math.round(lo + (hi - lo) * 0.2), Math.round((lo + hi) / 2), Math.round(hi - (hi - lo) * 0.2)])];
  let s = '';
  for (const tk of ticks) {
    s += `<line x1="${x0}" y1="${y(tk)}" x2="${x1}" y2="${y(tk)}" stroke="#F3E6EA" stroke-width="1"/>`;
    s += `<text x="${x0 - 8}" y="${y(tk) + 4}" text-anchor="end" font-size="12" fill="#8A6170">${tk}</text>`;
  }
  s += `<line x1="${x0}" y1="${y(avg)}" x2="${x1}" y2="${y(avg)}" stroke="#8A6170" stroke-width="1.5" stroke-dasharray="4 4"/>`;
  if (n > 1) s += `<polyline points="${cycles.map((c, i) => `${x(i)},${y(c.len)}`).join(' ')}" fill="none" stroke="#E46A8A" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  const maxI = lens.indexOf(Math.max(...lens));
  cycles.forEach((c, i) => {
    const last = i === n - 1;
    s += `<circle cx="${x(i)}" cy="${y(c.len)}" r="${last ? 6 : 5}" fill="#E46A8A" stroke="#fff" stroke-width="2"><title>${L.fmt(c.start, false)} 시작 · ${c.len}일</title></circle>`;
    if (i === maxI) s += `<text x="${x(i)}" y="${y(c.len) - 11}" text-anchor="middle" font-size="12" font-weight="700" fill="#4A2333">${c.len}일</text>`;
    else if (last) s += `<text x="${x(i)}" y="${y(c.len) + 20}" text-anchor="middle" font-size="12" font-weight="700" fill="#4A2333">${c.len}일</text>`;
    s += `<text x="${x(i)}" y="160" text-anchor="middle" font-size="12" fill="#8A6170">${L.fromKey(c.start).getUTCMonth() + 1}월</text>`;
  });
  const label = `최근 ${n}번의 주기 길이: ` + cycles.map((c) => `${L.fmt(c.start, false)} 시작 ${c.len}일`).join(', ') + `. 평균 ${avg.toFixed(1)}일.`;
  return `<svg class="plot" viewBox="0 0 ${W} 168" role="img" aria-label="${esc(label)}" style="font-family:'Gowun Batang',serif">${s}</svg>`;
}
function viewStats() {
  const st = L.computeStats(S.periods);
  const desc = [...st.sorted].reverse();
  const nextStartOf = (p) => {
    const i = st.sorted.indexOf(p);
    return st.sorted[i + 1]?.start_date || null;
  };
  const rows = desc.map((p) => {
    const dur = L.diffDays(p.start_date, p.end_date) + 1;
    const ns = nextStartOf(p);
    const cyc = ns ? `${L.diffDays(p.start_date, ns)}일` : st.ongoing && p === st.last ? '진행 중' : '–';
    return `<tr><th scope="row" style="text-align:left;font-weight:400">${L.fromKey(p.start_date).getUTCFullYear() !== new Date().getFullYear() ? L.fromKey(p.start_date).getUTCFullYear() + '년 ' : ''}${L.fmt(p.start_date, false)}</th><td class="r">${dur}일</td><td class="r"><b>${cyc}</b></td><td class="x"><button class="del" data-act="del" data-id="${p.id}" aria-label="${L.fmt(p.start_date, false)} 기록 지우기">×</button></td></tr>`;
  }).join('');
  const chart = st.recent.length
    ? `${chartSVG(st.recent, st.avgCycle)}<div class="avg-key"><svg width="22" height="4" aria-hidden="true"><line x1="0" y1="2" x2="22" y2="2" stroke="#8A6170" stroke-width="1.5" stroke-dasharray="4 4"/></svg>평균 ${st.avgCycle.toFixed(1)}일</div>`
    : `<div class="empty">${moon(56, { sleepy: true })}<br>그날을 두 번 이상 기록하면<br>주기 그래프가 그려져요</div>`;
  return `
    <div class="back-row"><button class="icon-btn" data-act="go" data-v="home" aria-label="뒤로">${I.left}</button><h1>주기 그래프</h1></div>
    <div class="tiles">
      <div class="tile on"><div>평균 주기</div><div>${st.recent.length ? st.cyc + '일' : '–'}</div></div>
      <div class="tile"><div>평균 기간</div><div>${st.last ? st.dur + '일' : '–'}</div></div>
      <div class="tile"><div>주기 범위</div><div>${st.recent.length ? (st.min === st.max ? st.min + '일' : `${st.min}–${st.max}일`) : '–'}</div></div>
    </div>
    <div class="card chart">
      <h2>최근 ${Math.max(st.recent.length, 1)}번의 주기 길이</h2>
      <div class="sub">시작일부터 다음 시작일까지 (일)</div>
      ${chart}
    </div>
    ${desc.length ? `<div class="row-card" style="padding:6px 16px"><table class="t">
      <thead><tr><th scope="col" style="width:42%;text-align:left">시작일</th><th scope="col" class="r" style="width:22%">기간</th><th scope="col" class="r" style="width:24%">주기</th><th scope="col" style="width:12%"><span style="position:absolute;left:-9999px">지우기</span></th></tr></thead>
      <tbody>${rows}</tbody></table></div>` : ''}`;
}

// ---------- 화면: 짝꿍 ----------
function viewPartner() {
  if (!S.ownerId) {
    const pre = sessionStorage.getItem('mg_code') || '';
    return `
      <div class="hero">${moon(80, { star: '#C9B6F5' })}<h1>짝꿍 연결</h1><p>받은 초대 코드를 넣어 주세요</p></div>
      <form data-form="redeem" class="card" style="display:flex;flex-direction:column;gap:12px" novalidate>
        <div class="field"><label for="code">초대 코드</label><input id="code" name="code" value="${esc(L.prettyCode(pre.toUpperCase()))}" placeholder="ABC-123" autocomplete="off" autocapitalize="characters" style="letter-spacing:4px;font-weight:700;text-align:center;font-size:22px"></div>
        <div class="err" id="code-err"></div>
        <button class="btn" type="submit" ${S.busy ? 'disabled' : ''}>연결하기</button>
      </form>
      <div class="grow"></div>
      <button class="text-btn" data-act="logout">로그아웃</button>`;
  }
  const st = L.computeStats(S.periods);
  const marks = L.dayMarks(S.periods, st.preds);
  let pushCard;
  if (S.pushOn) {
    pushCard = `<div class="note pink"><span class="icon-btn" style="width:40px;height:40px;box-shadow:none">${I.bell}</span><div style="flex-grow:1"><b>알림 받는 중</b><br><span style="font-size:14px">시작하면 바로 알려드릴게요</span></div><button class="text-btn" data-act="push-off">끄기</button></div>`;
  } else if (isIOS && !isStandalone()) {
    pushCard = `<div class="note pink"><span class="icon-btn" style="width:40px;height:40px;box-shadow:none">${I.bell}</span><div>알림을 받으려면 Safari 아래 <b>공유</b> 버튼 → <b>홈 화면에 추가</b>로 설치한 뒤, 거기서 몽글달을 열어 주세요.</div></div>`;
  } else {
    pushCard = `<div class="note pink"><span class="icon-btn" style="width:40px;height:40px;box-shadow:none">${I.bell}</span><div style="flex-grow:1"><b>알림이 꺼져 있어요</b><br><span style="font-size:14px">켜 두면 시작하는 날 알려드려요</span></div><button class="btn small" style="width:auto;padding:0 16px" data-act="push-on">켜기</button></div>`;
  }
  return `
    <div class="top">
      <div class="brand">${moon(40, { star: '#C9B6F5' })}<h1 style="font-size:22px">${esc(S.ownerName || '짝꿍')} 캘린더</h1></div>
      <span class="chip" style="display:flex;align-items:center;gap:6px;background:#fff;color:#6E4B58;min-height:32px;padding:0 12px;border-radius:16px">${I.eye}보기 전용</span>
    </div>
    ${calendar(S.month, { marks })}
    <div class="dday white">${ddayInner(st, { showAvg: false })}${moon(72, { sleepy: true, star: '' })}</div>
    ${pushCard}
    <div class="grow"></div>
    <p class="foot">기록은 짝꿍만 할 수 있어요</p>
    <div style="display:flex;justify-content:center;gap:8px"><button class="text-btn" data-act="unlink-owner">연결 끊기</button><button class="text-btn" data-act="logout">로그아웃</button></div>`;
}

// ---------- 그리기 ----------
function render() {
  document.body.classList.toggle('partner', S.view === 'partner');
  document.body.classList.toggle('home', S.view === 'home');
  const views = { auth: viewAuth, role: viewRole, home: viewHome, record: viewRecord, edit: viewEdit, connect: viewConnect, stats: viewStats, partner: viewPartner };
  $app.innerHTML = views[S.view] ? views[S.view]() : '<p class="loading">몽글몽글 불러오는 중…</p>';
}

// ---------- 데이터 ----------
async function loadOwner() {
  const me = S.user.id;
  const [{ data: periods, error }, { data: links }] = await Promise.all([
    sb.from('mg_periods').select('id, start_date, end_date').eq('owner_id', me).order('start_date'),
    sb.from('mg_links').select('partner_id').eq('owner_id', me),
  ]);
  if (error) throw error;
  S.periods = periods || [];
  const ids = (links || []).map((l) => l.partner_id);
  if (ids.length) {
    const { data: profs } = await sb.from('mg_profiles').select('id, nickname').in('id', ids);
    S.partners = ids.map((id) => ({ id, nickname: profs?.find((p) => p.id === id)?.nickname || '' }));
  } else {
    S.partners = [];
  }
}
async function loadPartner() {
  const me = S.user.id;
  const { data: links } = await sb.from('mg_links').select('owner_id').eq('partner_id', me).order('created_at', { ascending: false }).limit(1);
  S.ownerId = links?.[0]?.owner_id || null;
  if (S.ownerId) {
    const [{ data: prof }, { data: periods }] = await Promise.all([
      sb.from('mg_profiles').select('nickname').eq('id', S.ownerId).maybeSingle(),
      sb.from('mg_periods').select('id, start_date, end_date').eq('owner_id', S.ownerId).order('start_date'),
    ]);
    S.ownerName = prof?.nickname || '';
    S.periods = periods || [];
  } else {
    S.periods = [];
  }
  S.pushOn = await hasPush();
}
async function reload() {
  if (!S.profile?.role) return;
  if (S.profile.role === 'owner') await loadOwner();
  else await loadPartner();
}

async function afterLogin(user) {
  S.user = user;
  S.month = thisMonth();
  let { data: prof } = await sb.from('mg_profiles').select('*').eq('id', user.id).maybeSingle();
  if (!prof) {
    const nickname = (user.user_metadata?.nickname || user.email?.split('@')[0] || '').slice(0, 12);
    const res = await sb.from('mg_profiles').insert({ id: user.id, nickname }).select().single();
    prof = res.data || { id: user.id, nickname, role: null };
  }
  S.profile = prof;
  if (!prof.role) return go('role');
  try {
    await reload();
  } catch (e) {
    console.error(e);
    toast('불러오지 못했어요. 잠시 뒤 다시 열어 주세요');
  }
  go(prof.role === 'owner' ? 'home' : 'partner');
}

// ---------- 알림 (짝꿍 폰) ----------
function b64ToBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
async function hasPush() {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return !!sub;
}
async function pushOn() {
  if (!pushSupported()) {
    toast(isIOS ? '홈 화면에 추가한 몽글달에서 켜 주세요' : '이 브라우저는 알림을 지원하지 않아요');
    return;
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    toast('알림이 허용되지 않았어요. 설정에서 몽글달 알림을 켜 주세요');
    return;
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ||
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC_KEY) }));
    const j = sub.toJSON();
    const { error } = await sb.from('mg_push_subs').upsert({ endpoint: j.endpoint, user_id: S.user.id, p256dh: j.keys.p256dh, auth: j.keys.auth });
    if (error) throw error;
    S.pushOn = true;
    toast('알림을 켰어요');
  } catch (e) {
    console.error(e);
    toast('알림을 켜지 못했어요. 다시 시도해 주세요');
  }
  render();
}
async function pushOff() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await sb.from('mg_push_subs').delete().eq('endpoint', sub.endpoint);
    await sub.unsubscribe();
  }
  S.pushOn = false;
  render();
}

// ---------- 시작일 저장 (기록하기 화면, 홈의 + 버튼 공용) ----------
async function saveStart(date, notify) {
  const plan = L.planStart(S.periods, date);
  if (plan.error) throw new Error(plan.error);
  const { data, error } = await sb.from('mg_periods').insert({ owner_id: S.user.id, start_date: plan.start, end_date: plan.end }).select('id').single();
  if (error) throw error;
  if (notify && L.shouldNotify(date) && S.partners.length) {
    const { data: res, error: fe } = await sb.functions.invoke('mg-notify', { body: { period_id: data.id } });
    if (fe) toast(`${L.fmt(date, false)} 시작으로 기록했어요. 알림은 보내지 못했어요`);
    else if (res?.sent > 0) toast(`${L.fmt(date, false)} 시작으로 기록하고 짝꿍에게 알렸어요`);
    else toast(`${L.fmt(date, false)} 시작으로 기록했어요. 짝꿍이 아직 알림을 켜지 않았어요`);
  } else {
    toast(`${L.fmt(date, false)} 시작으로 기록했어요`);
  }
}

// ---------- 동작 ----------
const actions = {
  'auth-mode': (el) => { S.authMode = el.dataset.m; render(); },
  go: async (el) => { go(el.dataset.v); },
  month: (el) => {
    const d = Number(el.dataset.d);
    if (S.view === 'record') S.rec.month = shiftMonth(S.rec.month, d);
    else if (S.view === 'edit') S.edit.month = shiftMonth(S.edit.month, d);
    else { S.month = shiftMonth(S.month, d); S.homeSel = null; }
    render();
  },
  role: async (el) => {
    const role = el.dataset.r;
    const { error } = await sb.from('mg_profiles').update({ role }).eq('id', S.user.id);
    if (error) return toast('저장하지 못했어요');
    S.profile.role = role;
    await reload();
    go(role === 'owner' ? 'home' : 'partner');
  },
  'open-rec': (el) => openRec(el.dataset.mode),
  'home-pick': (el) => {
    const k = el.dataset.k;
    S.homeSel = S.homeSel === k ? null : k;
    render();
  },
  'to-today': () => scrollToMonth(thisMonth()),
  'edit-open': () => {
    const sel = S.homeSel;
    const rec = sel ? recordAt(sel) : null;
    if (rec) return openEdit(rec, sel);
    const st = L.computeStats(S.periods);
    if (!sel && st.ongoing) return openEdit(st.last, L.todayKey());
    openRec('start', sel || L.todayKey());
  },
  'quick-add': async (el) => {
    if (S.busy) return;
    const k = el.dataset.k;
    S.busy = true;
    render();
    try {
      await saveStart(k, true);
      await loadOwner();
      S.homeSel = null;
    } catch (e) {
      console.error(e);
      toast(e.message && !e.code ? e.message : '기록하지 못했어요. 다시 시도해 주세요');
    }
    S.busy = false;
    render();
  },
  'edit-field': (el) => { S.edit.field = el.dataset.f; render(); },
  'edit-pick': (el) => {
    const k = el.dataset.k;
    if (S.edit.field === 'start') S.edit.start = k;
    else S.edit.end = k;
    render();
  },
  'edit-save': async () => {
    const e = S.edit;
    const plan = L.planEdit(S.periods, e.id, e.start, e.end);
    if (plan.error || S.busy) return;
    S.busy = true;
    render();
    const { error } = await sb.from('mg_periods').update({ start_date: plan.start, end_date: plan.end }).eq('id', e.id);
    S.busy = false;
    if (error) { render(); return toast('저장하지 못했어요. 다시 시도해 주세요'); }
    await loadOwner();
    S.homeSel = null;
    toast(`${L.fmt(plan.start, false)}–${L.fmt(plan.end, false)}로 고쳤어요`);
    go('home');
  },
  'edit-delete': async () => {
    const e = S.edit;
    if (!confirm(`${L.fmt(e.orig.start_date)}부터의 기록을 지울까요?`)) return;
    const { error } = await sb.from('mg_periods').delete().eq('id', e.id);
    if (error) return toast('지우지 못했어요');
    await loadOwner();
    S.homeSel = null;
    toast('기록을 지웠어요');
    go('home');
  },
  'rec-mode': (el) => { S.rec.mode = el.dataset.m; render(); },
  pick: (el) => {
    S.rec.date = el.dataset.k;
    S.rec.notify = L.shouldNotify(S.rec.date);
    render();
  },
  notify: (el) => { S.rec.notify = el.checked; },
  'save-rec': async () => {
    if (S.busy) return;
    const r = S.rec;
    S.busy = true;
    render();
    try {
      if (r.mode === 'start') {
        await saveStart(r.date, r.notify);
      } else {
        const plan = L.planEnd(S.periods, r.date);
        if (plan.error) throw new Error(plan.error);
        const { error } = await sb.from('mg_periods').update({ end_date: plan.end }).eq('id', plan.id);
        if (error) throw error;
        toast('끝난 날을 기록했어요');
      }
      await loadOwner();
      S.busy = false;
      S.homeSel = null;
      go('home');
    } catch (e) {
      console.error(e);
      S.busy = false;
      render();
      toast(e.message && !e.code ? e.message : '기록하지 못했어요. 다시 시도해 주세요');
    }
  },
  del: async (el) => {
    const p = S.periods.find((x) => x.id === el.dataset.id);
    if (!p || !confirm(`${L.fmt(p.start_date)} 기록을 지울까요?`)) return;
    const { error } = await sb.from('mg_periods').delete().eq('id', p.id);
    if (error) return toast('지우지 못했어요');
    await loadOwner();
    render();
    toast('지웠어요');
  },
  'make-code': async () => {
    S.busy = true;
    render();
    const { data, error } = await sb.rpc('mg_create_invite');
    S.busy = false;
    if (error) { render(); return toast('코드를 만들지 못했어요'); }
    S.invite = { code: data };
    render();
  },
  'copy-code': async () => {
    try { await navigator.clipboard.writeText(L.prettyCode(S.invite.code)); toast('코드를 복사했어요'); }
    catch { toast(L.prettyCode(S.invite.code)); }
  },
  'share-code': async () => {
    const url = `${location.origin}${location.pathname}?code=${S.invite.code}`;
    const text = `몽글달 짝꿍 초대 코드: ${L.prettyCode(S.invite.code)}`;
    if (navigator.share) {
      try { await navigator.share({ title: '몽글달', text, url }); } catch { /* 취소 */ }
    } else {
      try { await navigator.clipboard.writeText(`${text}\n${url}`); toast('초대 링크를 복사했어요'); } catch { toast(url); }
    }
  },
  'unlink-partner': async (el) => {
    const p = S.partners.find((x) => x.id === el.dataset.id);
    if (!confirm(`${p?.nickname || '짝꿍'}님과 연결을 끊을까요? 더 이상 캘린더를 볼 수 없어요.`)) return;
    const { error } = await sb.from('mg_links').delete().eq('owner_id', S.user.id).eq('partner_id', el.dataset.id);
    if (error) return toast('연결을 끊지 못했어요');
    await loadOwner();
    render();
    toast('연결을 끊었어요');
  },
  'unlink-owner': async () => {
    if (!confirm('연결을 끊을까요? 다시 보려면 새 초대 코드가 필요해요.')) return;
    const { error } = await sb.from('mg_links').delete().eq('owner_id', S.ownerId).eq('partner_id', S.user.id);
    if (error) return toast('연결을 끊지 못했어요');
    await loadPartner();
    render();
  },
  'push-on': () => pushOn(),
  'push-off': () => pushOff(),
  logout: async () => {
    if (S.profile?.role === 'partner' && S.pushOn) {
      try { await pushOff(); } catch { /* 무시 */ }
    }
    await sb.auth.signOut();
  },
};

$app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  if (el.dataset.act === 'notify') return; // 체크박스는 change에서 처리
  actions[el.dataset.act]?.(el);
});
$app.addEventListener('change', (e) => {
  const el = e.target.closest('[data-act="notify"]');
  if (el) actions.notify(el);
});

$app.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const fd = new FormData(form);
  if (form.dataset.form === 'auth') {
    const $err = document.getElementById('auth-err');
    const email = String(fd.get('email') || '').trim();
    const pw = String(fd.get('pw') || '');
    const nick = String(fd.get('nick') || '').trim();
    if (!email || pw.length < 6 || (S.authMode === 'signup' && !nick)) {
      $err.textContent = S.authMode === 'signup' ? '별명, 이메일, 6자 이상 비밀번호를 넣어 주세요' : '이메일과 비밀번호를 넣어 주세요';
      return;
    }
    $err.textContent = '';
    if (S.authMode === 'signup') {
      const { data, error } = await sb.auth.signUp({ email, password: pw, options: { data: { nickname: nick } } });
      if (error) { $err.textContent = error.message.includes('registered') ? '이미 가입된 이메일이에요' : '가입하지 못했어요. 다시 시도해 주세요'; return; }
      if (data.session) await afterLogin(data.user);
      else { S.authMode = 'login'; render(); toast('가입됐어요. 메일 인증 후 로그인해 주세요'); }
    } else {
      const { data, error } = await sb.auth.signInWithPassword({ email, password: pw });
      if (error) { $err.textContent = '이메일이나 비밀번호를 확인해 주세요'; return; }
      await afterLogin(data.user);
    }
  }
  if (form.dataset.form === 'redeem') {
    const $err = document.getElementById('code-err');
    const code = String(fd.get('code') || '').trim();
    if (!code) { $err.textContent = '코드를 넣어 주세요'; return; }
    S.busy = true;
    const { data, error } = await sb.rpc('mg_redeem_invite', { p_code: code });
    S.busy = false;
    if (error) {
      $err.textContent = error.message.includes('own_code') ? '내가 만든 코드는 쓸 수 없어요' : '코드가 맞지 않거나 시간이 지났어요';
      return;
    }
    sessionStorage.removeItem('mg_code');
    await loadPartner();
    render();
    toast(`${data || '짝꿍'}님과 연결됐어요`);
  }
});

// 앱으로 돌아오면 새로 불러오기 (짝꿍 화면이 최신 기록을 보도록)
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !S.user || S.busy) return;
  if (!['home', 'partner', 'stats'].includes(S.view)) return;
  try { await reload(); render(); } catch { /* 조용히 무시 */ }
});

// ---------- 확대·축소 막기 ----------
['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) =>
  document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });

// ---------- 시작 ----------
async function init() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  const code = new URLSearchParams(location.search).get('code');
  if (code) {
    sessionStorage.setItem('mg_code', code);
    history.replaceState(null, '', location.pathname);
  }
  sb.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      Object.assign(S, { user: null, profile: null, periods: [], partners: [], ownerId: null, ownerName: '', invite: null, pushOn: false });
      go('auth');
    }
  });
  const { data: { session } } = await sb.auth.getSession();
  if (session?.user) await afterLogin(session.user);
  else go('auth');
}
init();
