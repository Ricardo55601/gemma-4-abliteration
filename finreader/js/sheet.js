// 底部弹出卡片：词典释义 / LLM 流式释义 / 错误态
const sheet = () => document.getElementById('sheet');
const backdrop = () => document.getElementById('sheet-backdrop');
const content = () => document.getElementById('sheet-content');

let onDismiss = null;

export function showSheet(html, { dismiss } = {}) {
  onDismiss = dismiss || null;
  content().innerHTML = html;
  sheet().hidden = false;
  backdrop().hidden = false;
  return content();
}

export function hideSheet() {
  sheet().hidden = true;
  backdrop().hidden = true;
  onDismiss?.();
  onDismiss = null;
}

export function sheetVisible() { return !sheet().hidden; }

export function initSheet() {
  backdrop().addEventListener('click', hideSheet);
  let startY = null;
  sheet().addEventListener('touchstart', (e) => { startY = e.touches[0].clientY; }, { passive: true });
  sheet().addEventListener('touchmove', (e) => {
    if (startY !== null && e.touches[0].clientY - startY > 70 && content().scrollTop <= 0) {
      startY = null;
      hideSheet();
    }
  }, { passive: true });
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function glossaryCard(entry) {
  return `
    <h3>${esc(entry.term)}</h3>
    <div class="sheet-cat"><span class="badge">${esc(entry.category)}</span><span class="badge">内置词典</span></div>
    <p class="sheet-zh">${esc(entry.zh)}</p>
    <p class="sheet-en">${esc(entry.en)}</p>
    <div class="sheet-actions"><button class="btn" data-action="ask-ai">问 AI 详解</button></div>`;
}

export function loadingCard(phrase) {
  return `
    <h3>${esc(phrase)}</h3>
    <div class="sheet-cat"><span class="badge">AI 解释</span></div>
    <p class="sheet-zh" data-role="stream"><span class="spinner"></span>AI 解释中…</p>`;
}

export function errorCard(phrase, message, { showSettings } = {}) {
  return `
    <h3>${esc(phrase)}</h3>
    <p class="error">${esc(message)}</p>
    <div class="sheet-actions">
      ${showSettings ? '<button class="btn primary" data-action="goto-settings">去设置</button>' : '<button class="btn" data-action="retry">重试</button>'}
    </div>`;
}

export { esc };
