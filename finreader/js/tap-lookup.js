// 点按取词：tap 判定、caretRangeFromPoint 定位、跨 span 拼短语
const WORD_RE = /[A-Za-z0-9&''.\-]/;

function caretFromPoint(x, y) {
  if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(x, y);
    if (r) return { node: r.startContainer, offset: r.startOffset };
  }
  if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(x, y);
    if (p) return { node: p.offsetNode, offset: p.offset };
  }
  return null;
}

// 从文本节点某偏移向两侧扩到完整单词
function wordAt(text, offset) {
  if (!text) return null;
  let start = Math.min(offset, text.length - 1);
  if (start < 0) return null;
  if (!WORD_RE.test(text[start]) && start > 0 && WORD_RE.test(text[start - 1])) start -= 1;
  if (!WORD_RE.test(text[start])) return null;
  let end = start;
  while (start > 0 && WORD_RE.test(text[start - 1])) start -= 1;
  while (end < text.length - 1 && WORD_RE.test(text[end + 1])) end += 1;
  return { word: text.slice(start, end + 1), start, end: end + 1 };
}

// 同一视觉行的相邻 span（按 bounding rect 判断）
function sameLineSpans(span) {
  const layer = span.closest('.textLayer');
  if (!layer) return [span];
  const rect = span.getBoundingClientRect();
  const lineH = rect.height || 10;
  const spans = [...layer.querySelectorAll('span')].filter((s) => {
    const r = s.getBoundingClientRect();
    return Math.abs(r.top - rect.top) < lineH * 0.4;
  });
  spans.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
  return spans;
}

// 取被点单词及左右各 N 个邻词（跨 span），返回 { word, before[], after[] }
export function extractContext(x, y, neighbors = 3) {
  const caret = caretFromPoint(x, y);
  if (!caret || caret.node.nodeType !== Node.TEXT_NODE) return null;
  const span = caret.node.parentElement;
  if (!span || !span.closest('.textLayer')) return null;

  const text = caret.node.textContent;
  const w = wordAt(text, caret.offset);
  if (!w) return null;

  const spans = sameLineSpans(span);
  const idx = spans.indexOf(span);
  const lineText = spans.map((s) => s.textContent).join(' ');
  // 被点单词在整行文本中的位置：前面 span 的长度 + 行内偏移
  let prefix = 0;
  for (let i = 0; i < idx; i++) prefix += spans[i].textContent.length + 1;
  const wordStartInLine = prefix + w.start;

  const tokenize = (s) => s.split(/\s+/).filter(Boolean);
  const before = tokenize(lineText.slice(0, wordStartInLine)).slice(-neighbors);
  const after = tokenize(lineText.slice(prefix + w.end)).slice(0, neighbors);
  return { word: w.word, before, after, lineText };
}

const trimPunct = (s) => s.replace(/^[^A-Za-z0-9&]+|[^A-Za-z0-9)]+$/g, '');

// 生成包含被点单词的 n-gram 候选，最长优先
export function candidatePhrases({ word, before, after }, maxWords = 5) {
  const tokens = [...before, word, ...after].map(trimPunct).filter(Boolean);
  const wordIdx = before.map(trimPunct).filter(Boolean).length;
  const out = [];
  for (let len = Math.min(maxWords, tokens.length); len >= 1; len--) {
    for (let start = Math.max(0, wordIdx - len + 1); start <= wordIdx && start + len <= tokens.length; start++) {
      out.push(tokens.slice(start, start + len).join(' '));
    }
  }
  return out;
}

// tap 判定 + 选区 pill。onTap({x,y}), onSelection(text, rect)
export function initTapLookup(container, { onTap, onSelection, selectionButton }) {
  let down = null;

  container.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY, t: Date.now() };
  }, { passive: true });

  // 用 click（而非 pointerup）触发查询：若在 pointerup 里同步弹卡片，
  // 随后补发的 click 会落在刚出现的遮罩上把卡片立刻关掉
  container.addEventListener('click', (e) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const duration = Date.now() - down.t;
    down = null;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return; // 有选区 → 交给 selectionchange 流程
    if (moved < 10 && duration < 350) onTap({ x: e.clientX, y: e.clientY });
  });

  // 选区出现时在其上方显示「查询」pill
  document.addEventListener('selectionchange', () => {
    const sel = window.getSelection();
    const btn = selectionButton;
    if (!sel || sel.isCollapsed || !container.contains(sel.anchorNode)) {
      btn.hidden = true;
      return;
    }
    const text = sel.toString().trim();
    if (!text || text.length > 120) { btn.hidden = true; return; }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    const host = btn.offsetParent || document.body;
    const hostRect = host.getBoundingClientRect();
    btn.style.left = `${Math.max(8, rect.left - hostRect.left + rect.width / 2 - 30)}px`;
    btn.style.top = `${Math.max(8, rect.top - hostRect.top - 44)}px`;
    btn.hidden = false;
    btn.onclick = () => {
      btn.hidden = true;
      onSelection(text);
      sel.removeAllRanges();
    };
  });
}
