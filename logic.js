// 몽글달 계산 로직 (날짜·주기·예정일) — 화면 코드와 분리된 순수 함수들

export const END_OFFSET = 6; // 끝나는 날 = 시작일 포함 7일째
export const WD = ['일', '월', '화', '수', '목', '금', '토'];
const DAY = 86400000;

// 날짜는 모두 'YYYY-MM-DD' 문자열로 다뤄요 (시간대 문제 방지)
export function fromKey(k) {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
export function toKey(d) {
  return d.toISOString().slice(0, 10);
}
export function keyOf(y, m, d) {
  return toKey(new Date(Date.UTC(y, m, d)));
}
export function todayKey(now = new Date()) {
  return keyOf(now.getFullYear(), now.getMonth(), now.getDate());
}
export function addDays(k, n) {
  return toKey(new Date(fromKey(k).getTime() + n * DAY));
}
export function diffDays(a, b) {
  return Math.round((fromKey(b) - fromKey(a)) / DAY);
}
export function fmt(k, withWd = true) {
  const d = fromKey(k);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일` + (withWd ? ` (${WD[d.getUTCDay()]})` : '');
}
export function autoEnd(start) {
  return addDays(start, END_OFFSET);
}

// 기록 목록으로 평균 주기, 평균 기간, 다음 예정일 계산
// (미리 넣어 둔 앞으로의 기록은 평균 계산에서 빼고, 다음 예정일로 써요)
export function computeStats(periods, today = todayKey()) {
  const sorted = [...periods].sort((a, b) => (a.start_date < b.start_date ? -1 : 1));
  const done = sorted.filter((p) => p.start_date <= today);
  const upcoming = sorted.filter((p) => p.start_date > today);
  const cycles = [];
  for (let i = 1; i < done.length; i++) {
    const len = diffDays(done[i - 1].start_date, done[i].start_date);
    // 기록을 빠뜨려 생긴 너무 긴 간격은 주기 계산에서 빼요
    if (len >= 15 && len <= 60) cycles.push({ start: done[i - 1].start_date, len });
  }
  const recent = cycles.slice(-6);
  const avgCycle = recent.length ? recent.reduce((s, c) => s + c.len, 0) / recent.length : 28;
  const durs = done.slice(-6).map((p) => diffDays(p.start_date, p.end_date) + 1);
  const avgDur = durs.length ? durs.reduce((s, v) => s + v, 0) / durs.length : END_OFFSET + 1;
  const cyc = Math.round(avgCycle);
  const dur = Math.max(1, Math.round(avgDur));
  const last = done[done.length - 1] || null;

  let ongoing = null;
  if (last && today <= last.end_date) {
    ongoing = { day: diffDays(last.start_date, today) + 1, end: last.end_date };
  }

  const next = upcoming[0]?.start_date || (last ? addDays(last.start_date, cyc) : null);
  const preds = [];
  const base = upcoming.length ? upcoming[upcoming.length - 1].start_date : null;
  const firstPred = base ? addDays(base, cyc) : next;
  if (firstPred) {
    for (let k = 0; k < 3; k++) {
      const s = addDays(firstPred, k * cyc);
      preds.push({ start: s, end: addDays(s, dur - 1) });
    }
  }
  const lens = recent.map((c) => c.len);
  return {
    sorted,
    cycles,
    recent,
    avgCycle,
    avgDur,
    cyc,
    dur,
    last,
    ongoing,
    next,
    dday: next ? diffDays(today, next) : null,
    preds,
    min: lens.length ? Math.min(...lens) : null,
    max: lens.length ? Math.max(...lens) : null,
  };
}

// 짝꿍 알림: 오늘이나 이틀 전까지 시작한 기록만 바로 알려요 (앞으로의 날짜·오래된 기록은 X)
export function shouldNotify(start, today = todayKey()) {
  return start <= today && diffDays(start, today) <= 2;
}

// 이미 있는 기록의 시작일·끝난 날 고치기
export function planEdit(periods, id, start, end) {
  if (end < start) return { error: '끝난 날이 시작일보다 빨라요' };
  if (diffDays(start, end) > 15) return { error: '기간이 16일보다 길 수 없어요' };
  const clash = periods.find((p) => p.id !== id && !(end < p.start_date || start > p.end_date));
  if (clash) return { error: `${fmt(clash.start_date, false)} 기록과 겹쳐요` };
  return { id, start, end };
}

// 날짜별 표시 상태 만들기
//  kind: 'past' 지나간 그날(진하게) · 'soon' 앞으로 남은 예상 끝나는 날까지(흐리게) · 'pred' 다음 예정일(점선)
//  gid: 같은 막대로 이어지는 묶음 이름
export function dayMarks(periods, preds, today = todayKey()) {
  const marks = new Map();
  periods.forEach((p, i) => {
    for (let k = p.start_date; k <= p.end_date; k = addDays(k, 1)) {
      marks.set(k, { kind: k <= today ? 'past' : 'soon', gid: `p${i}` });
    }
  });
  preds.forEach((r, i) => {
    for (let k = r.start; k <= r.end; k = addDays(k, 1)) {
      if (!marks.has(k)) marks.set(k, { kind: 'pred', gid: `f${i}` });
    }
  });
  return marks;
}

// 새 시작 기록 검사: 겹치면 오류, 다음 기록과 겹치면 끝나는 날을 줄여요
export function planStart(periods, start) {
  const hit = periods.find((p) => start >= p.start_date && start <= p.end_date);
  if (hit) return { error: `이미 ${fmt(hit.start_date, false)}부터 기록된 날이에요` };
  let end = autoEnd(start);
  const nextRec = periods
    .filter((p) => p.start_date > start)
    .sort((a, b) => (a.start_date < b.start_date ? -1 : 1))[0];
  if (nextRec && end >= nextRec.start_date) end = addDays(nextRec.start_date, -1);
  return { start, end };
}

// 끝난 날 기록: 그날 이전에 시작한 가장 최근 기록(15일 이내)을 찾아요
export function planEnd(periods, end) {
  const target = periods
    .filter((p) => p.start_date <= end && diffDays(p.start_date, end) <= 15)
    .sort((a, b) => (a.start_date < b.start_date ? 1 : -1))[0];
  if (!target) return { error: '이 날 전에 시작한 기록이 없어요' };
  const clash = periods.find((p) => p.id !== target.id && p.start_date > target.start_date && p.start_date <= end);
  if (clash) return { error: '다음 기록과 겹쳐요' };
  return { id: target.id, start: target.start_date, end };
}

// 초대 코드 표시: ABC123 -> ABC-123
export function prettyCode(c) {
  return c && c.length === 6 ? `${c.slice(0, 3)}-${c.slice(3)}` : c || '';
}

// 그래프 요약 화면용: 2026년 12월 01일
export function fmtFull(k) {
  const d = fromKey(k);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}년 ${p(d.getUTCMonth() + 1)}월 ${p(d.getUTCDate())}일`;
}
