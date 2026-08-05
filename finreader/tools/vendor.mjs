// 把 pdfjs-dist legacy build 拷贝到 vendor/pdfjs/（提交进仓库，运行时零依赖）
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const src = join(root, 'node_modules', 'pdfjs-dist', 'legacy', 'build');
const dst = join(root, 'vendor', 'pdfjs');
mkdirSync(dst, { recursive: true });
for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
  copyFileSync(join(src, f), join(dst, f));
  console.log(`vendored ${f}`);
}
