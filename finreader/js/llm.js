// OpenAI 兼容 chat completions 客户端（流式 SSE），释义 / 提取 / 问答共用
import { getSettings } from './store.js';

export function llmConfigured() {
  const s = getSettings();
  return Boolean(s.llmBaseUrl && s.llmApiKey && s.llmModel);
}

export class LLMError extends Error {
  constructor(message, kind) {
    super(message);
    this.kind = kind; // 'no-config' | 'http' | 'network' | 'abort'
  }
}

// 核心：流式产出文本增量。onDelta(text) 逐段回调，返回完整文本。
export async function streamChat(messages, { onDelta, signal, temperature } = {}) {
  const s = getSettings();
  if (!llmConfigured()) throw new LLMError('未配置 AI 接口', 'no-config');
  const base = s.llmBaseUrl.replace(/\/+$/, '');
  const body = { model: s.llmModel, messages, stream: true };
  if (temperature !== undefined) body.temperature = temperature;

  let res;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.llmApiKey}` },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') throw new LLMError('已停止', 'abort');
    throw new LLMError('网络请求失败，请检查网络与 Base URL', 'network');
  }
  if (!res.ok) {
    // 某些兼容端点不支持 stream，去掉 stream 重试一次
    if (res.status === 400 || res.status === 422) {
      const retry = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.llmApiKey}` },
        body: JSON.stringify({ ...body, stream: false }),
        signal,
      }).catch(() => null);
      if (retry?.ok) {
        const json = await retry.json();
        const text = json.choices?.[0]?.message?.content || '';
        onDelta?.(text);
        return text;
      }
    }
    throw new LLMError(`接口返回 ${res.status}`, 'http');
  }

  const ctype = res.headers.get('content-type') || '';
  if (!ctype.includes('text/event-stream')) {
    const json = await res.json();
    const text = json.choices?.[0]?.message?.content || '';
    onDelta?.(text);
    return text;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split('\n\n');
      buffer = events.pop();
      for (const ev of events) {
        for (const line of ev.split('\n')) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') continue;
          try {
            const delta = JSON.parse(data).choices?.[0]?.delta?.content;
            if (delta) {
              full += delta;
              onDelta?.(delta);
            }
          } catch { /* 跳过坏帧 */ }
        }
      }
    }
  } catch (e) {
    if (e.name === 'AbortError' || signal?.aborted) throw new LLMError('已停止', 'abort');
    throw new LLMError('流式读取中断', 'network');
  }
  return full;
}

// 名词释义（词典未命中时）
export function defineTerm(phrase, context, opts = {}) {
  return streamChat([
    {
      role: 'system',
      content: '你是财报术语讲解助手。用中文向中文母语的个人投资者解释美股财报中的英文术语，结合给出的上下文，通俗准确，不超过150字。若该词不是财务/商业术语，直接给出普通词义。',
    },
    { role: 'user', content: `术语：${phrase}\n\n出现的上下文：\n${context || '（无）'}` },
  ], { ...opts, temperature: 0.3 });
}

// 从报表页文本提取指标（严格 JSON）
export async function extractMetrics(pagesText, opts = {}) {
  const text = await streamChat([
    {
      role: 'system',
      content:
        '你从美股财报（10-K/10-Q）文本中提取财务数据。只输出一个 JSON 对象，不要任何其他文字或代码围栏。格式：' +
        '{"currency":"USD","unit_scale":1000000,"periods":[{"period_label":"FY2024","period_end":"2024-09-28","is_annual":true}],' +
        '"values":{"revenue":[123.4],"net_income":[45.6],"gross_profit":[null],"operating_income":[null],"operating_cash_flow":[null],"total_assets":[null],"total_liabilities":[null],"stockholders_equity":[null],"eps_diluted":[null]}}。' +
        'values 中每个数组与 periods 等长、按同序对应；unit_scale 是文中数字的单位（如 in millions 则为 1000000）；找不到的值用 null。' +
        'period_label 规则：年报用 FY+年份；季报用 年份+Q+季度（如 2024Q3）。',
    },
    { role: 'user', content: pagesText.slice(0, 12000) },
  ], { ...opts, temperature: 0 });
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.periods)) {
    throw new LLMError('提取结果格式不正确', 'parse');
  }
  return parsed;
}
