// 指标定义、比例计算（纯函数）、EDGAR+PDF 合并
import { annualSeries, quarterlySeries } from './edgar.js';

// 指标 ↔ us-gaap tag 有序回退表；key 与 pdf-extract 的 values 字段一致
export const METRICS = [
  { key: 'revenue', label: '营业收入', kind: 'flow', unit: 'USD', tags: ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet'] },
  { key: 'gross_profit', label: '毛利润', kind: 'flow', unit: 'USD', tags: ['GrossProfit'] },
  { key: 'operating_income', label: '营业利润', kind: 'flow', unit: 'USD', tags: ['OperatingIncomeLoss'] },
  { key: 'net_income', label: '净利润', kind: 'flow', unit: 'USD', tags: ['NetIncomeLoss'] },
  { key: 'eps_diluted', label: '稀释每股收益', kind: 'flow', unit: 'USD/share', tags: ['EarningsPerShareDiluted'] },
  { key: 'rnd', label: '研发费用', kind: 'flow', unit: 'USD', tags: ['ResearchAndDevelopmentExpense'] },
  { key: 'operating_cash_flow', label: '经营现金流', kind: 'flow', unit: 'USD', tags: ['NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'] },
  { key: 'total_assets', label: '总资产', kind: 'instant', unit: 'USD', tags: ['Assets'] },
  { key: 'total_liabilities', label: '总负债', kind: 'instant', unit: 'USD', tags: ['Liabilities'] },
  { key: 'stockholders_equity', label: '股东权益', kind: 'instant', unit: 'USD', tags: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'] },
  { key: 'cash', label: '现金及等价物', kind: 'instant', unit: 'USD', tags: ['CashAndCashEquivalentsAtCarryingValue'] },
];

export const metricByKey = (key) => METRICS.find((m) => m.key === key);

// 从 companyfacts 取一个指标的序列（按 tag 优先级回退）
export function seriesFromFacts(facts, metric, mode) {
  for (const tag of metric.tags) {
    const rows = mode === 'annual'
      ? annualSeries(facts, tag, metric.kind)
      : quarterlySeries(facts, tag, metric.kind);
    if (rows && rows.length) return rows;
  }
  return [];
}

// ---------- 比例计算（纯函数，供测试直接引用） ----------

export function pctChange(cur, prev) {
  if (cur === null || cur === undefined || prev === null || prev === undefined || prev === 0) return null;
  return (cur - prev) / Math.abs(prev);
}

// rows 需按时间升序。年度模式加同比；季度模式加环比 + 同比（对齐 4 季前）
export function withChanges(rows, mode) {
  return rows.map((r, i) => {
    const out = { ...r };
    if (mode === 'annual') {
      out.yoy = i > 0 ? pctChange(r.val, rows[i - 1].val) : null;
    } else {
      out.qoq = i > 0 ? pctChange(r.val, rows[i - 1].val) : null;
      const prevYear = rows.find((p) => {
        const [y, q] = splitQuarter(p.periodKey);
        const [cy, cq] = splitQuarter(r.periodKey);
        return y === cy - 1 && q === cq;
      });
      out.yoy = prevYear ? pctChange(r.val, prevYear.val) : null;
    }
    return out;
  });
}

function splitQuarter(periodKey) {
  const m = periodKey.match(/^(\d{4})Q([1-4])$/);
  return m ? [Number(m[1]), Number(m[2])] : [null, null];
}

export function cagr(first, last, years) {
  if (!first || !last || first <= 0 || last <= 0 || years <= 0) return null;
  return Math.pow(last / first, 1 / years) - 1;
}

// margins: 各期利润 ÷ 同期营收
export function margins(rows, revenueRows) {
  const revByPeriod = new Map(revenueRows.map((r) => [r.periodKey, r.val]));
  return rows.map((r) => {
    const rev = revByPeriod.get(r.periodKey);
    return { ...r, margin: rev ? r.val / rev : null };
  });
}

// ---------- EDGAR + PDF 合并 ----------

// pdfRows: [{metric, periodKey, val, source:'pdf'}]
export function mergeSeries(edgarRows, pdfRows) {
  const out = [...edgarRows.map((r) => ({ ...r }))];
  const byPeriod = new Map(out.map((r) => [r.periodKey, r]));
  for (const p of pdfRows) {
    const existing = byPeriod.get(p.periodKey);
    if (!existing) {
      out.push({ periodKey: p.periodKey, end: p.end || '', val: p.val, source: 'pdf' });
    } else if (p.val !== null && existing.val !== null && Math.abs(pctChange(p.val, existing.val) ?? 0) > 0.01) {
      existing.conflict = { pdfVal: p.val }; // EDGAR 优先，差>1% 标记对照
    }
  }
  return out.sort((a, b) => (a.end || a.periodKey).localeCompare(b.end || b.periodKey));
}

// ---------- 展示格式化 ----------

const YI = 1e8; // 亿

export function fmtValue(val, unit) {
  if (val === null || val === undefined) return '—';
  if (unit === 'USD/share') return `$${val.toFixed(2)}`;
  const yi = val / YI;
  if (Math.abs(yi) >= 1) return `${yi.toLocaleString('zh-CN', { maximumFractionDigits: 1 })} 亿`;
  return `${(val / 1e6).toLocaleString('zh-CN', { maximumFractionDigits: 1 })} 百万`;
}

export function fmtPct(x, digits = 1) {
  if (x === null || x === undefined) return '—';
  const s = (x * 100).toFixed(digits);
  return `${x > 0 ? '+' : ''}${s}%`;
}
