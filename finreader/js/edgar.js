// SEC EDGAR XBRL 客户端：ticker→CIK、companyfacts、fact 筛选去重
import { getSettings, cacheGet, cachePut } from './store.js';

const DAY = 24 * 3600 * 1000;

export class EdgarError extends Error {
  constructor(message, kind) {
    super(message);
    this.kind = kind; // 'not-found' | 'network' | 'cors'
  }
}

async function fetchJson(url) {
  let res;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' } });
  } catch {
    throw new EdgarError('无法访问 SEC EDGAR，可能是网络或浏览器跨域限制', 'cors');
  }
  if (res.status === 404) throw new EdgarError('EDGAR 无此数据', 'not-found');
  if (!res.ok) throw new EdgarError(`EDGAR 返回 ${res.status}`, 'network');
  return res.json();
}

export function padCik(cik) {
  return String(cik).replace(/\D/g, '').padStart(10, '0');
}

// ticker 或 10 位 CIK → { cik10, name }
export async function resolveCompany(input) {
  const raw = input.trim().toUpperCase();
  if (/^\d{4,10}$/.test(raw)) return { cik10: padCik(raw), name: `CIK ${padCik(raw)}` };

  const s = getSettings();
  const url = `${s.edgarWwwBase}/files/company_tickers.json`;
  let table = await cacheGet('tickers', 30 * DAY);
  if (!table) {
    try {
      table = await fetchJson(url);
      await cachePut('tickers', table);
    } catch {
      // 在线表拿不到 → 内置快照兜底
      table = await (await fetch(new URL('../data/tickers-fallback.json', import.meta.url))).json();
    }
  }
  for (const row of Object.values(table)) {
    if (row.ticker === raw) return { cik10: padCik(row.cik_str), name: row.title };
  }
  throw new EdgarError(`找不到代码 ${raw}，可尝试直接输入 10 位 CIK`, 'not-found');
}

export async function fetchCompanyFacts(cik10) {
  const s = getSettings();
  const key = `companyfacts:${cik10}`;
  const cached = await cacheGet(key, DAY);
  if (cached) return cached;
  const json = await fetchJson(`${s.edgarDataBase}/api/xbrl/companyfacts/CIK${cik10}.json`);
  await cachePut(key, json);
  return json;
}

const inRange = (days, lo, hi) => days >= lo && days <= hi;
const durationDays = (f) => f.start && f.end ? (new Date(f.end) - new Date(f.start)) / DAY : null;

// 同一数据期间会在后续申报中作为对比期重复出现：fy/fp 是「申报文件」的期间，
// 不是「数据」的期间。因此按 (start|end) 分组：
//   - 数值/表单取最新申报（重述、修正生效）
//   - fy/fp 标签取最早申报（原始申报的 fy/fp 才对应数据本身的期间）
function groupByPeriod(rows) {
  const groups = new Map();
  for (const f of rows) {
    const key = `${f.start || ''}|${f.end}`;
    const g = groups.get(key);
    if (!g) groups.set(key, { orig: f, latest: f });
    else {
      if ((f.filed || '') < (g.orig.filed || '')) g.orig = f;
      if ((f.filed || '') > (g.latest.filed || '')) g.latest = f;
    }
  }
  return [...groups.values()];
}

function pickUnit(units) {
  const key = Object.keys(units).find((u) => u === 'USD' || u === 'USD/shares' || u === 'shares') || Object.keys(units)[0];
  return units[key] || [];
}

// 年度序列。kind: 'flow'（期间值）| 'instant'（时点值）
export function annualSeries(facts, tag, kind) {
  const units = facts.facts?.['us-gaap']?.[tag]?.units;
  if (!units) return null;
  const rows = pickUnit(units).filter((f) => {
    if (f.fp !== 'FY' || !f.form?.startsWith('10-K')) return false;
    if (kind === 'flow') {
      const d = durationDays(f);
      return d !== null && inRange(d, 330, 380);
    }
    return !f.start; // instant：无期间起点的时点值
  });
  return groupByPeriod(rows)
    .map(({ orig, latest }) => ({
      periodKey: `FY${orig.fy}`, end: latest.end, val: latest.val, form: latest.form, source: 'edgar',
    }))
    .sort((a, b) => a.end.localeCompare(b.end));
}

// 季度序列。flow 指标 Q4 需推导：FY − (Q1+Q2+Q3)
export function quarterlySeries(facts, tag, kind) {
  const units = facts.facts?.['us-gaap']?.[tag]?.units;
  if (!units) return null;
  const rows = pickUnit(units);

  let quarters;
  if (kind === 'flow') {
    const qRows = rows.filter((f) => {
      if (!/^Q[123]$/.test(f.fp || '')) return false;
      const d = durationDays(f);
      return d !== null && inRange(d, 80, 100);
    });
    quarters = groupByPeriod(qRows).map(({ orig, latest }) => ({
      periodKey: `${orig.fy}${orig.fp}`, end: latest.end, val: latest.val, form: latest.form, source: 'edgar',
    }));

    // Q4 = FY − (Q1+Q2+Q3)
    const annual = annualSeries(facts, tag, kind) || [];
    for (const fy of annual) {
      const y = fy.periodKey.slice(2);
      const q123 = ['Q1', 'Q2', 'Q3'].map((q) => quarters.find((r) => r.periodKey === `${y}${q}`));
      if (q123.every(Boolean) && !quarters.some((r) => r.periodKey === `${y}Q4`)) {
        quarters.push({
          periodKey: `${y}Q4`, end: fy.end,
          val: fy.val - q123.reduce((s, r) => s + r.val, 0),
          form: fy.form, source: 'edgar', derived: true,
        });
      }
    }
  } else {
    // instant：每季度末时点值直接可用（FY 条目即 Q4 末时点）
    const iRows = rows.filter((f) => /^(Q[123]|FY)$/.test(f.fp || '') && f.form?.startsWith('10-') && !f.start);
    const byPeriod = new Map();
    for (const { orig, latest } of groupByPeriod(iRows)) {
      const periodKey = orig.fp === 'FY' ? `${orig.fy}Q4` : `${orig.fy}${orig.fp}`;
      const prev = byPeriod.get(periodKey);
      if (!prev || latest.end > prev.end) byPeriod.set(periodKey, { ...latest, periodKey });
    }
    quarters = [...byPeriod.values()].map((f) => ({
      periodKey: f.periodKey, end: f.end, val: f.val, form: f.form, source: 'edgar',
    }));
  }
  return quarters.sort((a, b) => a.end.localeCompare(b.end));
}
