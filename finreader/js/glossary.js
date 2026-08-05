// 内置词典：归一化索引 + 最长短语优先匹配
let index = null; // Map<normalized, entry>
let maxWords = 1;

export function normalizeTerm(s) {
  return s
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^a-z0-9&'\- ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function variants(norm) {
  const out = new Set([norm]);
  const words = norm.split(' ');
  const last = words[words.length - 1];
  // 索引时生成朴素单复数变体，查询时无需词形还原
  if (last.endsWith('ies')) out.add([...words.slice(0, -1), last.slice(0, -3) + 'y'].join(' '));
  else if (last.endsWith('ses') || last.endsWith('xes')) out.add([...words.slice(0, -1), last.slice(0, -2)].join(' '));
  else if (last.endsWith('s') && !last.endsWith('ss')) out.add([...words.slice(0, -1), last.slice(0, -1)].join(' '));
  else if (last.endsWith('y')) out.add([...words.slice(0, -1), last.slice(0, -1) + 'ies'].join(' '));
  else out.add([...words.slice(0, -1), last + 's'].join(' '));
  return out;
}

export async function loadGlossary(url = new URL('../data/glossary.json', import.meta.url)) {
  if (index) return;
  const entries = await (await fetch(url)).json();
  index = new Map();
  for (const entry of entries) {
    const norm = normalizeTerm(entry.term);
    maxWords = Math.max(maxWords, norm.split(' ').length);
    for (const v of variants(norm)) {
      if (!index.has(v)) index.set(v, entry);
    }
  }
}

// 在候选短语列表中查找（调用方保证已按最长优先排序）
export function lookupPhrases(phrases) {
  if (!index) return null;
  for (const p of phrases) {
    const hit = index.get(normalizeTerm(p));
    if (hit) return hit;
  }
  return null;
}

export function glossaryMaxWords() { return maxWords; }
