// 设置页：LLM 接口配置、校验、存储用量
import { getSettings, saveSettings, storageEstimate } from './store.js';

const $ = (id) => document.getElementById(id);

export function initSettings({ onSaved } = {}) {
  const s = getSettings();
  $('set-llm-base').value = s.llmBaseUrl;
  $('set-llm-key').value = s.llmApiKey;
  $('set-llm-model').value = s.llmModel;

  $('settings-save').addEventListener('click', () => {
    const errEl = $('settings-error');
    errEl.hidden = true;
    const base = $('set-llm-base').value.trim().replace(/\/+$/, '');
    const key = $('set-llm-key').value.trim();
    const model = $('set-llm-model').value.trim();

    if (base && !/^https?:\/\//.test(base)) {
      errEl.textContent = 'Base URL 需以 http(s):// 开头，例如 https://api.openai.com/v1';
      errEl.hidden = false;
      return;
    }
    // 混合内容：https 页面无法请求 http 接口（浏览器静默拦截）
    if (base.startsWith('http://') && location.protocol === 'https:' && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(base)) {
      errEl.textContent = '当前页面是 https，浏览器会拦截 http 接口请求（混合内容）。请使用 https 的 Base URL。';
      errEl.hidden = false;
      return;
    }
    saveSettings({ llmBaseUrl: base, llmApiKey: key, llmModel: model });
    onSaved?.();
  });

  refreshStorageInfo();
}

export async function refreshStorageInfo() {
  const el = $('storage-info');
  const est = await storageEstimate();
  if (!est) { el.textContent = '无法获取存储用量'; return; }
  const mb = (n) => (n / 1024 / 1024).toFixed(1);
  el.textContent = `已用 ${mb(est.usage)} MB / 可用约 ${mb(est.quota)} MB（PDF、页文本与 EDGAR 缓存均存于本机浏览器）`;
}
