// 启动装配：view 切换、文库、阅读器、查词、指标、问答、设置
import { saveDoc, listDocs, getDoc, deleteDoc, updateDoc, getSettings, allPdfMetrics } from './store.js';
import { Viewer } from './viewer.js';
import { initTapLookup, extractContext, candidatePhrases } from './tap-lookup.js';
import { loadGlossary, lookupPhrases, glossaryMaxWords } from './glossary.js';
import { initSheet, showSheet, hideSheet, glossaryCard, loadingCard, errorCard, esc } from './sheet.js';
import { defineTerm, llmConfigured, LLMError } from './llm.js';
import { resolveCompany, fetchCompanyFacts, EdgarError } from './edgar.js';
import { METRICS, seriesFromFacts, withChanges, margins, mergeSeries, fmtValue, fmtPct, cagr } from './metrics.js';
import { renderTrendChart } from './chart.js';
import { runExtraction, buildConfirmTable, saveConfirmTable } from './pdf-extract.js';
import { QASession, renderAnswer } from './qa.js';
import { initSettings, refreshStorageInfo } from './settings.js';

const $ = (id) => document.getElementById(id);

// ---------- 全局状态 ----------
const state = {
  currentDoc: null,     // 打开的文档记录
  viewer: null,
  qa: new QASession(),
  facts: null,          // EDGAR companyfacts
  company: null,        // { cik10, name }
  mode: 'annual',
  selectedMetrics: ['revenue', 'net_income'],
  range: { start: null, end: null },
};

function toast(msg, ms = 2600) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, ms);
}

// ---------- view 切换 ----------
function switchView(name) {
  for (const v of document.querySelectorAll('.view')) v.hidden = v.dataset.view !== name;
  for (const t of document.querySelectorAll('#tabbar .tab')) t.classList.toggle('active', t.dataset.view === name);
  const isReader = name === 'reader';
  $('page-indicator').hidden = !isReader || !state.currentDoc;
  $('zoom-controls').hidden = !isReader || !state.currentDoc;
  $('topbar-title').textContent = isReader && state.currentDoc ? state.currentDoc.name : '财报阅读器';
  if (name === 'settings') refreshStorageInfo();
  if (name === 'metrics') $('extract-row').hidden = !state.currentDoc;
}

// ---------- 文库 ----------
async function renderLibrary() {
  const docs = (await listDocs()).sort((a, b) => b.addedAt - a.addedAt);
  const ul = $('doc-list');
  ul.innerHTML = docs.length ? '' : '<p class="hint">还没有文档，点击上方按钮上传</p>';
  for (const doc of docs) {
    const li = document.createElement('li');
    li.innerHTML = `
      <div class="doc-main">
        <div class="doc-name">${esc(doc.name)}</div>
        <div class="doc-meta">${(doc.size / 1024 / 1024).toFixed(1)} MB${doc.pageCount ? ` · ${doc.pageCount} 页` : ''}</div>
      </div>
      <button class="doc-del" aria-label="删除">✕</button>`;
    li.querySelector('.doc-main').addEventListener('click', () => openDoc(doc.id));
    li.querySelector('.doc-del').addEventListener('click', async (e) => {
      e.stopPropagation();
      await deleteDoc(doc.id);
      if (state.currentDoc?.id === doc.id) closeDoc();
      renderLibrary();
      toast('已删除');
    });
    ul.appendChild(li);
  }
}

function closeDoc() {
  state.viewer?.destroy();
  state.currentDoc = null;
  state.qa.setDocument(null);
  $('pdf-scroller').hidden = true;
  $('reader-empty').hidden = false;
}

async function openDoc(id) {
  const doc = await getDoc(id);
  if (!doc) return;
  state.currentDoc = doc;
  window.__finreaderTextReady = false;
  $('reader-empty').hidden = true;
  $('pdf-scroller').hidden = false;
  switchView('reader');
  try {
    const pages = await state.viewer.open(doc);
    $('page-total').textContent = String(pages);
    $('page-jump').value = '1';
    $('page-indicator').hidden = false;
    $('zoom-controls').hidden = false;
    $('topbar-title').textContent = doc.name;
    if (doc.pageCount !== pages) updateDoc({ ...doc, pageCount: pages }).catch(() => {});
  } catch (e) {
    toast('打开 PDF 失败，文件可能已损坏');
    closeDoc();
  }
}

// ---------- 查词 ----------
let lastLookup = null; // { phrase, context } 供重试

async function lookupPhrase(phrase, context) {
  lastLookup = { phrase, context };
  const entry = lookupPhrases([phrase]);
  if (entry) { bindSheetActions(showSheet(glossaryCard(entry)), entry, context); return; }
  await askAI(phrase, context);
}

async function lookupFromTap(pt) {
  const ctx = extractContext(pt.x, pt.y);
  if (!ctx) return;
  const phrases = candidatePhrases(ctx, glossaryMaxWords());
  if (!phrases.length) return;
  const entry = lookupPhrases(phrases);
  const contextText = ctx.lineText;
  if (entry) {
    lastLookup = { phrase: entry.term, context: contextText };
    bindSheetActions(showSheet(glossaryCard(entry)), entry, contextText);
    return;
  }
  // 词典未命中 → 用被点的单词问 AI
  await askAI(ctx.word, contextText);
}

async function askAI(phrase, context) {
  lastLookup = { phrase, context };
  if (!llmConfigured()) {
    bindSheetActions(showSheet(errorCard(phrase, '未配置 AI 接口，无法解释词典外的术语。', { showSettings: true })));
    return;
  }
  const el = showSheet(loadingCard(phrase));
  const target = el.querySelector('[data-role=stream]');
  let text = '';
  try {
    await defineTerm(phrase, context, {
      onDelta: (d) => {
        text += d;
        target.textContent = text;
      },
    });
  } catch (e) {
    if (e.kind === 'abort') return;
    bindSheetActions(showSheet(errorCard(phrase, e.message || 'AI 请求失败', { showSettings: e.kind === 'no-config' })));
  }
}

function bindSheetActions(el, entry, context) {
  el.querySelector('[data-action=ask-ai]')?.addEventListener('click', () => askAI(entry.term, context));
  el.querySelector('[data-action=goto-settings]')?.addEventListener('click', () => { hideSheet(); switchView('settings'); });
  el.querySelector('[data-action=retry]')?.addEventListener('click', () => {
    if (lastLookup) lookupPhrase(lastLookup.phrase, lastLookup.context);
  });
}

// ---------- 指标 ----------
function metricsStatus(msg) { $('metrics-status').textContent = msg || ''; }

function renderMetricChips() {
  const wrap = $('metric-chips');
  wrap.innerHTML = '';
  for (const m of METRICS) {
    const b = document.createElement('button');
    b.className = 'chip' + (state.selectedMetrics.includes(m.key) ? ' active' : '');
    b.textContent = m.label;
    b.dataset.key = m.key;
    b.addEventListener('click', () => {
      const i = state.selectedMetrics.indexOf(m.key);
      if (i >= 0) state.selectedMetrics.splice(i, 1);
      else state.selectedMetrics.push(m.key);
      b.classList.toggle('active');
      renderMetricsResult();
    });
    wrap.appendChild(b);
  }
}

async function fetchMetrics() {
  const input = $('ticker-input').value.trim();
  if (!input) { metricsStatus('请输入股票代码或 CIK'); return; }
  $('metrics-fetch').disabled = true;
  metricsStatus('查询公司…');
  try {
    state.company = await resolveCompany(input);
    metricsStatus(`获取 ${state.company.name} 的 EDGAR 数据…`);
    state.facts = await fetchCompanyFacts(state.company.cik10);
    metricsStatus(`${state.company.name}（数据来源：SEC EDGAR）`);
    populateRange();
    await renderMetricsResult();
  } catch (e) {
    state.facts = null;
    metricsStatus(e instanceof EdgarError ? e.message : '查询失败，请稍后再试');
    $('metrics-result').innerHTML = '';
  } finally {
    $('metrics-fetch').disabled = false;
  }
}

// 用营收序列的期间集合填充起止下拉
function populateRange() {
  if (!state.facts) { $('period-range').hidden = true; return; }
  const rev = seriesFromFacts(state.facts, METRICS[0], state.mode);
  const periods = rev.map((r) => r.periodKey);
  if (!periods.length) { $('period-range').hidden = true; return; }
  const startSel = $('period-start');
  const endSel = $('period-end');
  startSel.innerHTML = endSel.innerHTML = '';
  for (const p of periods) {
    startSel.add(new Option(p, p));
    endSel.add(new Option(p, p));
  }
  const defaultCount = state.mode === 'annual' ? 5 : 8;
  startSel.value = periods[Math.max(0, periods.length - defaultCount)];
  endSel.value = periods[periods.length - 1];
  state.range = { start: startSel.value, end: endSel.value };
  $('period-range').hidden = false;
}

function inRange(rows) {
  const { start, end } = state.range;
  if (!start || !end) return rows;
  const keys = rows.map((r) => r.periodKey);
  const si = keys.indexOf(start);
  const ei = keys.indexOf(end);
  if (si < 0 || ei < 0) return rows;
  return rows.slice(si, ei + 1);
}

async function pdfRowsFor(metricKey) {
  const all = await allPdfMetrics();
  return all.filter((r) => r.metric === metricKey);
}

async function renderMetricsResult() {
  const wrap = $('metrics-result');
  wrap.innerHTML = '';
  if (!state.facts && !(await allPdfMetrics()).length) return;

  const revenueAll = state.facts
    ? mergeSeries(seriesFromFacts(state.facts, METRICS[0], state.mode), await pdfRowsFor('revenue'))
    : mergeSeries([], await pdfRowsFor('revenue'));

  for (const key of state.selectedMetrics) {
    const metric = METRICS.find((m) => m.key === key);
    if (!metric) continue;
    const edgarRows = state.facts ? seriesFromFacts(state.facts, metric, state.mode) : [];
    const merged = mergeSeries(edgarRows, await pdfRowsFor(key));
    if (!merged.length) continue;

    let rows = withChanges(inRange(merged), state.mode);
    const isProfit = ['gross_profit', 'operating_income', 'net_income'].includes(key);
    if (isProfit) rows = margins(rows, revenueAll);

    const block = document.createElement('div');
    block.className = 'metric-block';
    const growth = rows.length >= 2 && state.mode === 'annual'
      ? cagr(rows[0].val, rows[rows.length - 1].val, rows.length - 1)
      : null;
    block.innerHTML = `
      <h3>${esc(metric.label)}${growth !== null ? `<span class="badge">CAGR ${fmtPct(growth)}</span>` : ''}</h3>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>期间</th><th>数值</th><th>${state.mode === 'annual' ? '同比' : '环比'}</th>${state.mode === 'quarterly' ? '<th>同比</th>' : ''}${isProfit ? '<th>利润率</th>' : ''}</tr></thead>
        <tbody>${rows.map((r) => {
          const chg = state.mode === 'annual' ? r.yoy : r.qoq;
          const cls = (x) => x === null || x === undefined ? '' : x >= 0 ? 'pos' : 'neg';
          return `<tr>
            <td>${esc(r.periodKey)}${r.derived ? '<span class="badge">推导</span>' : ''}${r.source === 'pdf' ? '<span class="badge pdf">PDF</span>' : ''}${r.conflict ? ' ⚠' : ''}</td>
            <td title="${r.end || ''}${r.conflict ? ` / PDF 值 ${fmtValue(r.conflict.pdfVal, metric.unit)}` : ''}">${fmtValue(r.val, metric.unit)}</td>
            <td class="${cls(chg)}">${fmtPct(chg)}</td>
            ${state.mode === 'quarterly' ? `<td class="${cls(r.yoy)}">${fmtPct(r.yoy)}</td>` : ''}
            ${isProfit ? `<td>${r.margin !== null && r.margin !== undefined ? (r.margin * 100).toFixed(1) + '%' : '—'}</td>` : ''}
          </tr>`;
        }).join('')}</tbody>
      </table></div>
      <canvas class="metric-chart"></canvas>`;
    wrap.appendChild(block);
    renderTrendChart(block.querySelector('canvas'), rows, { format: (v) => fmtValue(v, metric.unit) });
  }

  // 指标数据喂给问答上下文
  state.qa.setMetricsContext(buildMetricsContextText(wrap));
}

function buildMetricsContextText(wrap) {
  const lines = [];
  for (const block of wrap.querySelectorAll('.metric-block')) {
    const title = block.querySelector('h3')?.textContent || '';
    const rows = [...block.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.children].map((td) => td.textContent.trim()).join(' | ')).join('\n');
    lines.push(`${title}\n${rows}`);
  }
  return lines.join('\n\n').slice(0, 3000);
}

// ---------- PDF 提取 ----------
async function extractFromPdf() {
  if (!state.currentDoc) { toast('请先在文库打开一份 PDF'); return; }
  const target = $('extract-result');
  const texts = state.viewer.getAllTexts();
  if (!texts.size) { target.innerHTML = '<p class="hint">页文本还在解析中，稍等几秒再试</p>'; return; }
  target.innerHTML = '<p class="status"><span class="spinner"></span>提取中…</p>';
  let extraction = null;
  try {
    extraction = await runExtraction(texts, { onStatus: (m) => { target.querySelector('.status').textContent = m; } });
  } catch (e) {
    target.innerHTML = `<p class="hint">${esc(e.message || '提取失败')}${e.kind === 'no-config' ? '' : '，已提供空表可手动填写'}</p>`;
  }
  target.insertAdjacentHTML('beforeend', buildConfirmTable(extraction));
  $('extract-save').addEventListener('click', async () => {
    const n = await saveConfirmTable($('extract-table'), state.currentDoc.id);
    toast(`已保存 ${n} 项到本地历史数据`);
    target.innerHTML = '';
    renderMetricsResult();
  });
}

// ---------- 问答 ----------
let qaAbort = null;

function appendMsg(role, html) {
  const div = document.createElement('div');
  div.className = `msg ${role}`;
  div.innerHTML = html;
  $('qa-messages').appendChild(div);
  $('qa-messages').scrollTop = $('qa-messages').scrollHeight;
  return div;
}

async function sendQuestion() {
  const input = $('qa-input');
  const q = input.value.trim();
  if (!q) return;
  if (!llmConfigured()) {
    appendMsg('assistant', '<p>还没有配置 AI 接口。请到「设置」填写 Base URL、API Key 和模型名。</p>');
    return;
  }
  input.value = '';
  appendMsg('user', `<p>${esc(q)}</p>`);
  const bubble = appendMsg('assistant', '<p><span class="spinner"></span>思考中…</p>');
  $('qa-send').hidden = true;
  $('qa-stop').hidden = false;
  qaAbort = new AbortController();
  let text = '';
  try {
    await state.qa.ask(q, {
      signal: qaAbort.signal,
      onDelta: (d) => {
        text += d;
        bubble.innerHTML = renderAnswer(text);
        $('qa-messages').scrollTop = $('qa-messages').scrollHeight;
      },
    });
  } catch (e) {
    if (e.kind !== 'abort') bubble.innerHTML = `<p class="error">${esc(e.message || '请求失败')}</p>`;
    else if (!text) bubble.remove();
  } finally {
    $('qa-send').hidden = false;
    $('qa-stop').hidden = true;
    qaAbort = null;
  }
}

// ---------- 启动 ----------
async function main() {
  initSheet();
  loadGlossary().catch(() => toast('词典加载失败'));

  // tab
  for (const t of document.querySelectorAll('#tabbar .tab')) {
    t.addEventListener('click', () => switchView(t.dataset.view));
  }
  $('reader-open-library').addEventListener('click', () => switchView('library'));

  // viewer
  state.viewer = new Viewer({
    scroller: $('pdf-scroller'),
    pagesEl: $('pdf-pages'),
    onPageChange: (page, total) => {
      $('page-jump').value = String(page);
      $('page-total').textContent = String(total);
    },
    onTextReady: (texts) => {
      state.qa.setDocument(texts);
      window.__finreaderTextReady = true; // 供测试等待文本抽取完成
    },
  });
  $('page-jump').addEventListener('change', () => state.viewer.goToPage(Number($('page-jump').value) || 1));
  $('zoom-in').addEventListener('click', () => state.viewer.zoomIn());
  $('zoom-out').addEventListener('click', () => state.viewer.zoomOut());
  $('zoom-fit').addEventListener('click', () => state.viewer.fitWidth());

  // 捏合缩放：双指时用 CSS transform 即时反馈，松手后按最终倍率重渲染
  const scroller = $('pdf-scroller');
  const pagesEl = $('pdf-pages');
  const pinchPointers = new Map();
  let pinch = null;
  scroller.addEventListener('pointerdown', (e) => {
    pinchPointers.set(e.pointerId, e);
    if (pinchPointers.size === 2) {
      const [a, b] = [...pinchPointers.values()];
      pinch = {
        startDist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        startScale: state.viewer.scale,
        ratio: 1,
      };
    }
  });
  scroller.addEventListener('pointermove', (e) => {
    if (!pinch || !pinchPointers.has(e.pointerId)) return;
    pinchPointers.set(e.pointerId, e);
    if (pinchPointers.size === 2) {
      const [a, b] = [...pinchPointers.values()];
      pinch.ratio = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / pinch.startDist;
      pagesEl.style.transform = `scale(${pinch.ratio})`;
    }
  });
  const endPinch = (e) => {
    pinchPointers.delete(e.pointerId);
    if (pinch && pinchPointers.size < 2) {
      pagesEl.style.transform = '';
      state.viewer.setScale(pinch.startScale * pinch.ratio);
      pinch = null;
      lastTap = 0; // 双指松开不算双击
    }
  };
  scroller.addEventListener('pointerup', endPinch);
  scroller.addEventListener('pointercancel', endPinch);

  // 双击缩放切换
  let lastTap = 0;
  scroller.addEventListener('pointerup', () => {
    if (pinch || pinchPointers.size > 0) return;
    const now = Date.now();
    if (now - lastTap < 300) {
      const v = state.viewer;
      v.setScale(Math.abs(v.scale - v.baseScale) < 0.01 ? v.baseScale * 1.75 : v.baseScale);
    }
    lastTap = now;
  });

  initTapLookup($('pdf-scroller'), {
    onTap: (pt) => lookupFromTap(pt),
    onSelection: (text) => lookupPhrase(text, text),
    selectionButton: $('selection-lookup'),
  });

  // 文库
  $('file-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';
    try {
      const doc = await saveDoc(file);
      await renderLibrary();
      openDoc(doc.id);
    } catch {
      toast('保存失败，可能是存储空间不足');
    }
  });
  renderLibrary();

  // 指标
  renderMetricChips();
  $('metrics-fetch').addEventListener('click', fetchMetrics);
  $('ticker-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') fetchMetrics(); });
  $('period-mode').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    state.mode = btn.dataset.mode;
    for (const b of document.querySelectorAll('#period-mode .seg-btn')) b.classList.toggle('active', b === btn);
    populateRange();
    renderMetricsResult();
  });
  for (const id of ['period-start', 'period-end']) {
    $(id).addEventListener('change', () => {
      state.range = { start: $('period-start').value, end: $('period-end').value };
      renderMetricsResult();
    });
  }
  $('extract-btn').addEventListener('click', extractFromPdf);

  // 问答
  $('qa-send').addEventListener('click', sendQuestion);
  $('qa-stop').addEventListener('click', () => qaAbort?.abort());
  $('qa-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendQuestion(); }
  });
  $('qa-messages').addEventListener('click', (e) => {
    const cite = e.target.closest('.cite');
    if (cite) {
      switchView('reader');
      state.viewer.goToPage(Number(cite.dataset.page));
    }
  });

  // 设置
  initSettings({ onSaved: () => toast('已保存') });

  // SW（仅 https / localhost）
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

main();
