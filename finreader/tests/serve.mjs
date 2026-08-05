// 测试服务器：静态托管 finreader/ + 同源 mock API（EDGAR / LLM 真分块 SSE）
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const PORT = Number(process.env.PORT || 8765);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.pdf': 'application/pdf',
};

const fixtures = join(root, 'tests', 'fixtures');
const requests = []; // 收到的 mock 请求记录，供测试断言

// mock LLM 的回答：根据请求里的关键词返回不同文案，统一走分块 SSE
function mockAnswer(body) {
  const text = JSON.stringify(body.messages || []);
  if (text.includes('术语：')) {
    return '这是一个模拟的术语解释：该词指财报中的调整项目，用于测试流式渲染。';
  }
  if (text.includes('只输出一个 JSON 对象')) {
    return JSON.stringify({
      currency: 'USD',
      unit_scale: 1000000,
      periods: [
        { period_label: 'FY2024', period_end: '2024-09-28', is_annual: true },
        { period_label: 'FY2023', period_end: '2023-09-30', is_annual: true },
      ],
      values: {
        revenue: [200000, 180000],
        net_income: [50000, 45000],
        gross_profit: [80000, 68400],
        operating_income: [50000, 41500],
        operating_cash_flow: [null, null],
        total_assets: [null, null],
        total_liabilities: [null, null],
        stockholders_equity: [null, null],
        eps_diluted: [3.25, 2.9],
      },
    });
  }
  return '模拟回答：本财年营收为 2,000 亿美元，同比增长 11%。（第 3 页）';
}

function sseChunks(text, n = 8) {
  const size = Math.ceil(text.length / n);
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; });
    req.on('end', () => resolve(data));
  });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const path = url.pathname;

  // ---- mock 检查端点（?tag= 过滤，配合并行测试的独立命名空间）----
  if (path === '/mock/_requests') {
    const tag = url.searchParams.get('tag');
    if (req.method === 'DELETE') {
      if (tag) {
        for (let i = requests.length - 1; i >= 0; i--) if (requests[i].tag === tag) requests.splice(i, 1);
      } else requests.length = 0;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(tag ? requests.filter((r) => r.tag === tag) : requests));
    return;
  }

  // ---- mock EDGAR ----
  if (path === '/mock/edgar-www/files/company_tickers.json') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(readFileSync(join(fixtures, 'company_tickers.json')));
    return;
  }
  const factsMatch = path.match(/^\/mock\/edgar\/api\/xbrl\/companyfacts\/CIK(\d{10})\.json$/);
  if (factsMatch) {
    requests.push({ url: path, method: req.method });
    if (factsMatch[1] === '0000320193') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(readFileSync(join(fixtures, 'companyfacts-demo.json')));
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{}');
    }
    return;
  }

  // ---- mock LLM（真分块 SSE，20ms 间隔，验证增量渲染）----
  // 路径支持 /mock/llm/v1/... 和 /mock/llm/<tag>/v1/...（tag 用于并行测试隔离）
  const llmMatch = path.match(/^\/mock\/llm(?:\/([^/]+))?\/v1\/chat\/completions$/);
  if (llmMatch && req.method === 'POST') {
    let body = {};
    try { body = JSON.parse(await readBody(req)); } catch { /* 保持空对象 */ }
    requests.push({ url: path, method: 'POST', body, tag: llmMatch[1] || '' });
    const answer = mockAnswer(body);
    if (body.stream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      const chunks = sseChunks(answer);
      let i = 0;
      const tick = () => {
        if (i < chunks.length) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: chunks[i] } }] })}\n\n`);
          i += 1;
          setTimeout(tick, 20);
        } else {
          res.write('data: [DONE]\n\n');
          res.end();
        }
      };
      tick();
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: answer } }] }));
    }
    return;
  }

  // ---- 静态文件 ----
  let filePath = normalize(join(root, path === '/' ? 'index.html' : path.slice(1)));
  if (!filePath.startsWith(root)) {
    res.writeHead(403).end();
    return;
  }
  if (existsSync(filePath) && statSync(filePath).isDirectory()) filePath = join(filePath, 'index.html');
  if (!existsSync(filePath)) {
    res.writeHead(404).end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' });
  res.end(readFileSync(filePath));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`serve.mjs on http://127.0.0.1:${PORT}`);
});
