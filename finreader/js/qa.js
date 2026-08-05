// 问答：BM25-lite 检索 + 中→英关键词映射 + 流式聊天
import { streamChat, llmConfigured } from './llm.js';
import { esc } from './sheet.js';

const ZH_EN = {
  营收: 'revenue net sales', 收入: 'revenue', 毛利: 'gross profit margin', 毛利率: 'gross margin',
  净利润: 'net income', 净利: 'net income', 利润: 'income profit', 亏损: 'loss',
  费用: 'expenses', 研发: 'research development', 销售费用: 'selling marketing',
  现金流: 'cash flow', 现金: 'cash', 资产: 'assets', 负债: 'liabilities debt',
  权益: 'equity', 股东: 'stockholders shareholders', 存货: 'inventory',
  应收: 'receivable', 商誉: 'goodwill', 减值: 'impairment', 回购: 'repurchase buyback',
  分红: 'dividend', 股息: 'dividend', 债务: 'debt borrowings', 税: 'tax',
  风险: 'risk factors', 诉讼: 'litigation legal', 指引: 'guidance outlook', 展望: 'outlook',
  同比: 'year over year increase decrease', 增长: 'growth increased', 下降: 'decreased decline',
  员工: 'employees headcount', 裁员: 'restructuring workforce', 并购: 'acquisition',
  分部: 'segment', 地区: 'geographic region', 客户: 'customers', 竞争: 'competition',
  资本开支: 'capital expenditures', 每股收益: 'earnings per share', 股权激励: 'stock-based compensation',
};

// ---------- 检索 ----------

export function buildChunks(pageTexts, maxLen = 900) {
  const chunks = [];
  for (const [pageNo, text] of pageTexts) {
    const paras = text.split(/\n{2,}/);
    let cur = '';
    for (const p of paras) {
      if (cur && cur.length + p.length > maxLen) {
        chunks.push({ pageNo, text: cur });
        cur = '';
      }
      cur = cur ? `${cur}\n${p}` : p;
      while (cur.length > maxLen) {
        chunks.push({ pageNo, text: cur.slice(0, maxLen) });
        cur = cur.slice(maxLen);
      }
    }
    if (cur.trim()) chunks.push({ pageNo, text: cur });
  }
  return chunks;
}

const tokenize = (s) => (s.toLowerCase().match(/[a-z][a-z0-9'&-]*|\d+(?:\.\d+)?/g) || []);

export function buildIndex(chunks) {
  const df = new Map();
  const docs = chunks.map((c) => {
    const tf = new Map();
    const tokens = tokenize(c.text);
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    return { ...c, tf, len: tokens.length };
  });
  const avgLen = docs.reduce((s, d) => s + d.len, 0) / (docs.length || 1);
  return { docs, df, avgLen, N: docs.length };
}

function expandQuery(question) {
  let q = question;
  for (const [zh, en] of Object.entries(ZH_EN)) {
    if (question.includes(zh)) q += ` ${en}`;
  }
  return q;
}

export function retrieve(index, question, topK = 6) {
  const terms = [...new Set(tokenize(expandQuery(question)))];
  const scored = index.docs.map((d) => {
    let score = 0;
    for (const t of terms) {
      const tf = d.tf.get(t) || 0;
      if (!tf) continue;
      const df = index.df.get(t) || 1;
      const idf = Math.log(1 + (index.N - df + 0.5) / (df + 0.5));
      score += (tf / (tf + 1.2 * (0.25 + 0.75 * d.len / index.avgLen))) * idf;
    }
    return { chunk: d, score };
  });
  return scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, topK).map((s) => s.chunk);
}

// ---------- 对话 ----------

const SYSTEM_PROMPT =
  '你是财报分析助手，帮中文用户解读美股财报。规则：用中文回答；引用资料时标注页码，格式如 (第12页)；' +
  '所有数字必须来自提供的资料或指标数据，不得编造；资料里没有的信息就明说不确定；回答简洁分点。';

export class QASession {
  constructor() {
    this.history = []; // {role, content}
    this.index = null;
    this.metricsContext = '';
  }

  setDocument(pageTexts) {
    this.index = pageTexts?.size ? buildIndex(buildChunks(pageTexts)) : null;
  }

  setMetricsContext(text) { this.metricsContext = text || ''; }

  buildMessages(question) {
    const parts = [];
    if (this.index) {
      const hits = retrieve(this.index, question);
      if (hits.length) {
        parts.push('[资料]\n' + hits.map((h) => `（第 ${h.pageNo} 页）${h.text}`).join('\n---\n'));
      }
    }
    if (this.metricsContext) parts.push(`[指标数据]\n${this.metricsContext}`);
    parts.push(`[问题]\n${question}`);

    let content = parts.join('\n\n');
    if (content.length > 8000) content = content.slice(content.length - 8000);
    return [
      { role: 'system', content: SYSTEM_PROMPT },
      ...this.history.slice(-8), // 近 4 轮
      { role: 'user', content },
    ];
  }

  async ask(question, { onDelta, signal }) {
    if (!llmConfigured()) throw new Error('no-config');
    const messages = this.buildMessages(question);
    const answer = await streamChat(messages, { onDelta, signal });
    this.history.push({ role: 'user', content: question }, { role: 'assistant', content: answer });
    return answer;
  }
}

// 转义后应用白名单 markdown（粗体/列表/换行）+ 页码引用 chip
export function renderAnswer(text) {
  let html = esc(text);
  html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/(?:（|\()第\s*(\d+)\s*页(?:）|\))/g, '<span class="cite" data-page="$1">第$1页</span>');
  const lines = html.split('\n');
  let out = '';
  let inList = false;
  for (const line of lines) {
    const m = line.match(/^\s*(?:[-•*]|\d+[.、])\s+(.*)$/);
    if (m) {
      if (!inList) { out += '<ul>'; inList = true; }
      out += `<li>${m[1]}</li>`;
    } else {
      if (inList) { out += '</ul>'; inList = false; }
      if (line.trim()) out += `<p>${line}</p>`;
    }
  }
  if (inList) out += '</ul>';
  return out || '<p></p>';
}
