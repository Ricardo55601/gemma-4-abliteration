// 从当前 PDF 提取财务指标：启发式定位报表页 → LLM 严格 JSON 提取 → 用户确认后入库
import { extractMetrics, llmConfigured, LLMError } from './llm.js';
import { savePdfMetric } from './store.js';
import { METRICS } from './metrics.js';
import { esc } from './sheet.js';

const STATEMENT_RE = /CONSOLIDATED\s+(STATEMENTS?\s+OF\s+(OPERATIONS|INCOME|CASH\s+FLOWS)|BALANCE\s+SHEETS?)/i;

// 返回疑似财务报表页码列表
export function findStatementPages(pageTexts) {
  const hits = [];
  for (const [pageNo, text] of pageTexts) {
    if (STATEMENT_RE.test(text)) hits.push(pageNo);
  }
  return hits;
}

export async function runExtraction(pageTexts, { onStatus } = {}) {
  if (!llmConfigured()) throw new LLMError('未配置 AI 接口，无法自动提取（可在下方表格手动填写）', 'no-config');
  const pages = findStatementPages(pageTexts);
  if (pages.length === 0) throw new LLMError('未找到财务报表页（Consolidated Statements）', 'not-found');
  onStatus?.(`定位到报表页：第 ${pages.join('、')} 页，AI 提取中…`);
  const text = pages.map((n) => `[第 ${n} 页]\n${pageTexts.get(n)}`).join('\n\n');
  return extractMetrics(text);
}

// 提取结果 → 可编辑确认表 HTML。extraction 为空时给出手动录入的空表
export function buildConfirmTable(extraction) {
  const periods = extraction?.periods?.length
    ? extraction.periods
    : [{ period_label: 'FY2024', is_annual: true }];
  const scale = extraction?.unit_scale || 1;
  const keys = METRICS.filter((m) => m.unit === 'USD').map((m) => m.key);

  const head = periods.map((p) => `<th>${esc(p.period_label)}</th>`).join('');
  const body = keys.map((key) => {
    const label = METRICS.find((m) => m.key === key).label;
    const vals = extraction?.values?.[key] || [];
    const cells = periods.map((_, i) => {
      const v = vals[i];
      const display = v === null || v === undefined ? '' : String(v * scale / 1e6);
      return `<td contenteditable inputmode="decimal" data-key="${key}" data-period="${esc(periods[i].period_label)}">${esc(display)}</td>`;
    }).join('');
    return `<tr><td>${esc(label)}</td>${cells}</tr>`;
  }).join('');

  return `
    <p class="hint">单位：百万美元。可直接修改单元格，确认无误后保存。</p>
    <div class="table-wrap"><table class="data" id="extract-table">
      <thead><tr><th>指标</th>${head}</tr></thead>
      <tbody>${body}</tbody>
    </table></div>
    <div class="row"><button id="extract-save" class="btn primary">保存到本地历史数据</button></div>`;
}

// 读取确认表并入库
export async function saveConfirmTable(tableEl, docId) {
  let saved = 0;
  for (const cell of tableEl.querySelectorAll('td[contenteditable]')) {
    const raw = cell.textContent.replace(/[,\s]/g, '');
    if (raw === '') continue;
    const num = Number(raw);
    if (!Number.isFinite(num)) continue;
    await savePdfMetric(docId, cell.dataset.key, cell.dataset.period, num * 1e6);
    saved += 1;
  }
  return saved;
}
