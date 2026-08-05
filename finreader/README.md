# 财报阅读器（finreader）

一个**移动端优先的静态 PWA**，用于阅读美股财报（10-K / 10-Q PDF）：

- 📖 **点词释义** — 阅读中点按英文术语，秒出双语释义卡（内置 ~190 条财报/GAAP 术语离线词典）；词典没有的词自动请求 AI 结合上下文用中文解释；长按选中多词短语后点「查询」也可以
- 📊 **指标历史** — 输入股票代码，自动从 SEC EDGAR（官方免费 XBRL 数据，无需注册）拉取营收、净利润、毛利率等指标的年度/季度历史，计算同比、环比、CAGR、利润率，并画趋势图；季度模式下 Q4 由「全年 − 前三季」推导并标注
- 🗂 **多期财报库** — 上传同一公司多期财报 PDF 存在本机，可用 AI 从报表页提取数据（提取结果可编辑确认），与 EDGAR 数据合并成本地历史库（数据冲突 >1% 会标 ⚠ 对照）
- 💬 **AI 问答** — 就当前财报自由提问（中文问英文报告也行），回答基于报告原文检索并标注页码，点页码直接跳转原文

纯静态、无构建、无后端：vanilla JS + 内嵌 pdf.js。数据（PDF、页文本、EDGAR 缓存、API Key）全部只存在你自己的浏览器里。

> 本目录是仓库内一个独立子项目，与仓库其余部分（Gemma abliteration 研究）无关。

## 快速开始（电脑）

```bash
cd finreader
python3 -m http.server 8000
# 浏览器打开 http://localhost:8000
```

## 在 iPhone / iPad 上使用

两种方式：

**方式一：GitHub Pages（推荐，随时随地可用）**

1. 仓库 Settings → Pages → 开启（Deploy from branch）
2. iPhone Safari 打开 `https://<你的用户名>.github.io/<仓库名>/finreader/`
3. 点分享按钮 → **添加到主屏幕** → 之后像原生 App 一样全屏使用，支持离线打开（词典查词离线可用）

**方式二：局域网**

电脑上 `python3 -m http.server 8000`，iPhone 与电脑连同一 Wi-Fi，Safari 访问 `http://<电脑IP>:8000`。（http 非 localhost 环境没有离线缓存，其余功能正常）

## 配置 AI 接口（问答 / 生词解释 / PDF 提取需要）

「设置」页填三项，兼容任何 **OpenAI 格式**的 chat completions 接口：

| 项 | 示例 |
|---|---|
| Base URL | `https://api.openai.com/v1`（或任何兼容端点） |
| API Key | `sk-...` |
| 模型 | `gpt-5.2` 等 |

- Key 只明文存在**你本机浏览器** localStorage，不经过任何第三方服务器；建议使用低额度 Key
- 页面是 https 时接口也必须是 https（浏览器会静默拦截混合内容）
- 不配置 AI 也能用：词典查词、EDGAR 指标查询、手动录入 PDF 数据均不依赖 AI

## 数据来源

- **SEC EDGAR XBRL API**（`data.sec.gov`）：美股上市公司经审计的申报数据，免费、无需注册。首次查询按公司缓存 24 小时；代码→CIK 对照表在线获取失败时用内置快照兜底，也可直接输入 10 位 CIK
- **你上传的 PDF**：报表页由启发式定位（Consolidated Statements 标题），AI 提取为结构化数据后需你确认才入库

## 已知限制

- 扫描版 PDF（无文字层）不支持点词、问答与提取
- 非美股公司没有 EDGAR 数据（可用 PDF 提取路径）
- iOS 上以浏览器标签页使用时，本地存储可能被系统在闲置 7 天后回收——**添加到主屏幕**后存储更持久；重要数据源 PDF 请自行留底
- EDGAR 的浏览器跨域访问依赖 SEC 的 CORS 配置，如遇「无法访问 SEC EDGAR」提示可稍后重试

## 开发与测试

```bash
cd finreader
npm install          # 仅开发依赖：pdfjs-dist + @playwright/test
npm run vendor       # 升级 pdfjs-dist 后重新拷贝 vendor/pdfjs/（产物已提交）
npm test             # Playwright 全量测试（本地 mock EDGAR/LLM，无外网依赖）
npm run serve        # 本地静态服务
```

- 测试夹具：`tools/make_fixture_pdf.py`（fpdf2）生成模拟 10-K；`tools/make_icons.py`（Pillow）生成图标
- mock 服务（`tests/serve.mjs`）提供真实分块 SSE 的 LLM mock 和 EDGAR fixture，`/mock/_requests` 可断言请求体
- 发布新版本时 bump `sw.js` 里的 `CACHE` 版本号，否则老用户拿不到更新
