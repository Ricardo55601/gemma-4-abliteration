// 无依赖 canvas 趋势图：单序列 bar，DPR 感知，点按/悬停 tooltip
// 设计：细 bar + 4px 圆角端部（锚定基线）、2px 间隙、首末/最值选择性标注、坐标线弱化
// 配色已用 dataviz 验证器校验（#2563eb/#b91c1c，light surface 全项通过）
// 负值同时有位置编码（基线下方），颜色为辅助
const BAR_COLOR = '#2563eb';
const BAR_NEG = '#b91c1c';
const GRID = '#e2e8f0';
const INK_MUTED = '#64748b';

export function renderTrendChart(canvas, rows, { format = (v) => String(v) } = {}) {
  const data = rows.filter((r) => r.val !== null && r.val !== undefined);
  if (data.length === 0) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = canvas.clientWidth || canvas.parentElement.clientWidth || 320;
  const cssH = canvas.clientHeight || 120;
  canvas.width = cssW * dpr;
  canvas.height = cssH * dpr;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const pad = { top: 18, right: 6, bottom: 18, left: 6 };
  const plotW = cssW - pad.left - pad.right;
  const plotH = cssH - pad.top - pad.bottom;

  const vals = data.map((r) => r.val);
  const max = Math.max(0, ...vals);
  const min = Math.min(0, ...vals);
  const span = max - min || 1;
  const yOf = (v) => pad.top + (max - v) / span * plotH;
  const baseline = yOf(0);

  // 基线（弱化网格）
  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad.left, baseline);
  ctx.lineTo(cssW - pad.right, baseline);
  ctx.stroke();

  const n = data.length;
  const gap = 2;
  const barW = Math.max(3, Math.min(28, plotW / n - gap));
  const step = plotW / n;
  const r = Math.min(4, barW / 2);
  const bars = [];

  data.forEach((row, i) => {
    const x = pad.left + step * i + (step - barW) / 2;
    const y = yOf(row.val);
    const top = Math.min(y, baseline);
    const h = Math.max(1, Math.abs(y - baseline));
    ctx.fillStyle = row.val >= 0 ? BAR_COLOR : BAR_NEG;
    // 圆角只在数据端（远离基线一侧），锚定基线；老 Safari 无 roundRect 则画直角
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, top, barW, h, row.val >= 0 ? [r, r, 0, 0] : [0, 0, r, r]);
    } else {
      ctx.rect(x, top, barW, h);
    }
    ctx.fill();
    bars.push({ x, w: barW, row });
  });

  // 选择性标注：最大值、最小值（若为负）、末值
  ctx.fillStyle = INK_MUTED;
  ctx.font = '10px -apple-system, sans-serif';
  const labeled = new Set();
  const labelBar = (i, above) => {
    if (labeled.has(i)) return;
    labeled.add(i);
    const { x, w, row } = bars[i];
    const text = format(row.val);
    const tw = ctx.measureText(text).width;
    const tx = Math.max(2, Math.min(cssW - tw - 2, x + w / 2 - tw / 2));
    const ty = above ? yOf(row.val) - 5 : yOf(row.val) + 12;
    ctx.fillText(text, tx, ty);
  };
  labelBar(vals.indexOf(Math.max(...vals)), true);
  if (Math.min(...vals) < 0) labelBar(vals.indexOf(Math.min(...vals)), false);
  labelBar(n - 1, vals[n - 1] >= 0);

  // 首末期标签
  ctx.fillText(data[0].periodKey, pad.left, cssH - 5);
  const lastLabel = data[n - 1].periodKey;
  ctx.fillText(lastLabel, cssW - pad.right - ctx.measureText(lastLabel).width, cssH - 5);

  // tooltip：点按/悬停显示最近 bar 的期间与数值
  let tip = canvas.parentElement.querySelector('.chart-tip');
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'chart-tip';
    tip.style.cssText = 'position:absolute;background:#1e293b;color:#fff;font-size:11px;padding:3px 8px;border-radius:6px;pointer-events:none;white-space:nowrap;z-index:5;display:none;';
    canvas.parentElement.style.position = 'relative';
    canvas.parentElement.appendChild(tip);
  }
  const showTip = (clientX) => {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const i = Math.max(0, Math.min(n - 1, Math.floor((x - pad.left) / step)));
    const { row } = bars[i];
    tip.textContent = `${row.periodKey}: ${format(row.val)}`;
    tip.style.display = 'block';
    tip.style.left = `${Math.min(Math.max(0, x - 30), cssW - 90)}px`;
    tip.style.top = '0px';
  };
  canvas.onpointermove = (e) => showTip(e.clientX);
  canvas.onpointerdown = (e) => showTip(e.clientX);
  canvas.onpointerleave = () => { tip.style.display = 'none'; };
}
