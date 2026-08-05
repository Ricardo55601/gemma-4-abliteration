// pdf.js 封装：懒渲染、text layer、缩放、内存上限
import { savePageText, getDocTexts, updateDoc } from './store.js';

const MAX_LIVE_PAGES = 8;
const DPR_CAP = 2;

let pdfjsLib = null;
async function loadPdfjs() {
  if (pdfjsLib) return pdfjsLib;
  pdfjsLib = await import('../vendor/pdfjs/pdf.min.mjs');
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  return pdfjsLib;
}

export class Viewer {
  constructor({ scroller, pagesEl, onPageChange, onTextReady }) {
    this.scroller = scroller;
    this.pagesEl = pagesEl;
    this.onPageChange = onPageChange;
    this.onTextReady = onTextReady;
    this.pdf = null;
    this.docId = null;
    this.scale = 1;
    this.baseScale = 1;
    this.pageEls = [];
    this.rendered = new Map(); // pageNo -> { task }
    this.observer = null;
    this.currentPage = 1;
    this.pageTexts = new Map();
    this._scrollHandler = () => this._updateCurrentPage();
  }

  async open(doc) {
    const lib = await loadPdfjs();
    this.destroy();
    this.docId = doc.id;
    const buf = await doc.blob.arrayBuffer();
    this.pdf = await lib.getDocument({ data: new Uint8Array(buf) }).promise;

    if (doc.pageCount !== this.pdf.numPages) {
      updateDoc({ ...doc, pageCount: this.pdf.numPages }).catch(() => {});
    }

    const first = await this.pdf.getPage(1);
    const unscaled = first.getViewport({ scale: 1 });
    const avail = Math.max(320, this.scroller.clientWidth - 16);
    this.baseScale = avail / unscaled.width;
    this.scale = this.baseScale;
    // 官方 CSS 里 .page 的 --total-scale-factor 从祖先继承 --scale-factor，
    // 必须设在页面容器上（pdf.js 只写到 textLayer 自身，.page 读不到）
    this.pagesEl.style.setProperty('--scale-factor', String(this.scale));

    this.pagesEl.innerHTML = '';
    this.pageEls = [];
    for (let n = 1; n <= this.pdf.numPages; n++) {
      const el = document.createElement('div');
      el.className = 'page';
      el.dataset.page = String(n);
      // 先用第 1 页宽高比占位，渲染时按真实 viewport 校正
      el.dataset.uw = String(unscaled.width);
      el.dataset.uh = String(unscaled.height);
      el.style.width = `${unscaled.width * this.scale}px`;
      el.style.height = `${unscaled.height * this.scale}px`;
      this.pagesEl.appendChild(el);
      this.pageEls.push(el);
    }

    this._observe();
    this.scroller.addEventListener('scroll', this._scrollHandler, { passive: true });
    this.currentPage = 1;
    this.onPageChange?.(1, this.pdf.numPages);

    this._loadOrExtractText();
    return this.pdf.numPages;
  }

  _observe() {
    this.observer?.disconnect();
    this.observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const n = Number(e.target.dataset.page);
        if (e.isIntersecting) this._renderPage(n);
        else this._evictIfFar(n);
      }
    }, { root: this.scroller, rootMargin: '150% 0px' });
    for (const el of this.pageEls) this.observer.observe(el);
  }

  async _renderPage(n) {
    if (this.rendered.has(n)) return;
    this.rendered.set(n, {});
    let page;
    try {
      page = await this.pdf.getPage(n);
    } catch {
      this.rendered.delete(n);
      return;
    }
    const el = this.pageEls[n - 1];
    if (!el || !this.rendered.has(n)) return;

    const unscaled = page.getViewport({ scale: 1 });
    el.dataset.uw = String(unscaled.width);
    el.dataset.uh = String(unscaled.height);
    const viewport = page.getViewport({ scale: this.scale });
    el.style.width = `${viewport.width}px`;
    el.style.height = `${viewport.height}px`;

    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const task = page.render({ canvasContext: ctx, viewport });
    this.rendered.set(n, { task, page });
    try {
      await task.promise;
    } catch {
      return; // 取消或失败
    }
    if (!this.rendered.has(n)) return;
    el.innerHTML = '';
    el.appendChild(canvas);

    // text layer
    const layer = document.createElement('div');
    layer.className = 'textLayer';
    layer.style.setProperty('--scale-factor', String(this.scale));
    layer.dataset.page = String(n);
    el.appendChild(layer);
    try {
      const textLayer = new pdfjsLib.TextLayer({
        textContentSource: page.streamTextContent(),
        container: layer,
        viewport,
      });
      await textLayer.render();
    } catch { /* text layer 失败不影响阅读 */ }

    this._evictExcess(n);
  }

  _evictExcess(keepNear) {
    if (this.rendered.size <= MAX_LIVE_PAGES) return;
    const nums = [...this.rendered.keys()].sort((a, b) => Math.abs(b - keepNear) - Math.abs(a - keepNear));
    while (this.rendered.size > MAX_LIVE_PAGES && nums.length) {
      const n = nums.shift();
      if (Math.abs(n - keepNear) <= 1) continue;
      this._evict(n);
    }
  }

  _evictIfFar(n) {
    if (Math.abs(n - this.currentPage) > MAX_LIVE_PAGES) this._evict(n);
  }

  _evict(n) {
    const entry = this.rendered.get(n);
    if (!entry) return;
    try { entry.task?.cancel(); } catch { /* 已完成 */ }
    try { entry.page?.cleanup(); } catch { /* 忽略 */ }
    this.rendered.delete(n);
    const el = this.pageEls[n - 1];
    if (el) el.innerHTML = '';
  }

  _updateCurrentPage() {
    const mid = this.scroller.scrollTop + this.scroller.clientHeight / 2;
    let page = 1;
    for (let i = 0; i < this.pageEls.length; i++) {
      const el = this.pageEls[i];
      if (el.offsetTop <= mid) page = i + 1;
      else break;
    }
    if (page !== this.currentPage) {
      this.currentPage = page;
      this.onPageChange?.(page, this.pdf?.numPages || 0);
    }
  }

  goToPage(n) {
    const el = this.pageEls[Math.max(1, Math.min(n, this.pageEls.length)) - 1];
    if (el) this.scroller.scrollTo({ top: el.offsetTop - 8, behavior: 'smooth' });
  }

  async setScale(scale) {
    const clamped = Math.max(0.5, Math.min(scale, 3));
    if (Math.abs(clamped - this.scale) < 0.01) return;
    const anchorPage = this.currentPage;
    this.scale = clamped;
    this.pagesEl.style.setProperty('--scale-factor', String(clamped));
    for (const n of [...this.rendered.keys()]) this._evict(n);
    for (const el of this.pageEls) {
      el.style.width = `${Number(el.dataset.uw) * clamped}px`;
      el.style.height = `${Number(el.dataset.uh) * clamped}px`;
    }
    this.goToPage(anchorPage);
    this._observe(); // 重新触发可见页渲染
  }

  zoomIn() { return this.setScale(this.scale * 1.25); }
  zoomOut() { return this.setScale(this.scale / 1.25); }
  fitWidth() { return this.setScale(this.baseScale); }

  // 页文本：优先读缓存，否则空闲时抽取并入库
  async _loadOrExtractText() {
    const cached = await getDocTexts(this.docId);
    if (cached.length === this.pdf.numPages) {
      for (const row of cached) this.pageTexts.set(row.pageNo, row.text);
      this.onTextReady?.(this.pageTexts);
      return;
    }
    const idle = window.requestIdleCallback || ((fn) => setTimeout(() => fn({ timeRemaining: () => 8 }), 60));
    const docId = this.docId;
    let n = 1;
    const step = async () => {
      if (docId !== this.docId) return;
      const until = Math.min(n + 4, this.pdf.numPages);
      for (; n <= until; n++) {
        try {
          const page = await this.pdf.getPage(n);
          const content = await page.getTextContent();
          let text = '';
          let lastY = null;
          for (const item of content.items) {
            if (!('str' in item)) continue;
            const y = item.transform?.[5];
            if (lastY !== null && y !== undefined && Math.abs(y - lastY) > 2) text += '\n';
            else if (text && !text.endsWith(' ') && !text.endsWith('\n')) text += ' ';
            text += item.str;
            if (item.hasEOL) text += '\n';
            if (y !== undefined) lastY = y;
          }
          text = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
          this.pageTexts.set(n, text);
          savePageText(docId, n, text).catch(() => {});
        } catch { /* 跳过失败页 */ }
      }
      if (n <= this.pdf.numPages) idle(step);
      else this.onTextReady?.(this.pageTexts);
    };
    idle(step);
  }

  getPageText(n) { return this.pageTexts.get(n) || ''; }
  getAllTexts() { return this.pageTexts; }

  destroy() {
    this.observer?.disconnect();
    this.scroller.removeEventListener('scroll', this._scrollHandler);
    for (const n of [...this.rendered.keys()]) this._evict(n);
    try { this.pdf?.destroy(); } catch { /* 忽略 */ }
    this.pdf = null;
    this.docId = null;
    this.pageTexts = new Map();
  }
}
