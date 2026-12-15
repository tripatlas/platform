#!/usr/bin/env node
/**
 * 仓库卫生检查：本机路径、仓库外材料引用与开发阶段编号注释。
 *
 * 模式在运行时拼接，避免脚本自身命中禁用模式。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXCLUDED = new Set(['node_modules', 'dist', 'build', '.git', 'coverage', '.vite', 'generated']);
const SCAN = ['packages/shared/src', 'apps/server/src', 'apps/server/test', 'apps/web/src', 'apps/web/test', 'scripts', 'README.md', 'TODO.md', 'AGENTS.md'];
const ID_SCAN = ['packages/shared/src', 'apps/server/src', 'apps/server/test', 'apps/web/src', 'apps/web/test'];

const LOCAL_RULES = [
  { label: 'Windows 盘符绝对路径', re: new RegExp('(?<![A-Za-z0-9])[A-Za-z]:[\\\\/](?![\\\\/])[A-Za-z_]') },
  { label: 'Unix 用户主目录', re: new RegExp('/(?:home|Users)/') },
  { label: '仓库外文档章节引用', re: new RegExp('(?:PRD|架构) ' + '§') },
  { label: '需求编号引用', re: new RegExp('FR-' + '[0-9]') },
  { label: '仓库外材料路径', re: new RegExp(['..', '..', 'docs'].join('/')) },
];

// 能力码与阶段/验收/接口编号；不包含 JSON 里的真实枚举与行程天数标签。
const ID_RULES = [
  { label: '能力码', re: new RegExp('\\bC(?:0[1-9]|1[0-5])\\b') },
  { label: '阶段/验收编号', re: new RegExp('\\b(?:M[1-9]|R[1-9]|T[1-9]|H[1-9]|BUG-[0-9]{2})\\b') },
  { label: '接口内部编号', re: new RegExp('\\b(?:A[0-9]{2}|E0[0-9]|Y0[12]|I0[0-9]|S0[0-9])\\b') },
];

function collect(target, acc = []) {
  const full = path.join(ROOT, target);
  let stat;
  try {
    stat = statSync(full);
  } catch {
    return acc;
  }
  if (stat.isFile()) {
    acc.push(full);
    return acc;
  }
  for (const entry of readdirSync(full)) {
    if (EXCLUDED.has(entry)) continue;
    collect(path.relative(ROOT, path.join(full, entry)), acc);
  }
  return acc;
}

function isCommentOrTitle(line) {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) return true;
  return /^(?:it|test|describe)(?:\.(?:each|only|skip))?\(/.test(trimmed);
}

const violations = [];
const seen = new Set();
for (const file of SCAN.flatMap((t) => collect(t))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const rule of LOCAL_RULES) {
      if (rule.re.test(line)) violations.push({ file: rel, line: i + 1, label: rule.label, text: line.trim().slice(0, 100) });
    }
  });
  seen.add(rel);
}

for (const file of ID_SCAN.flatMap((t) => collect(t))) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  if (!/\.(?:ts|tsx|js|mjs)$/.test(rel)) continue;
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    if (!isCommentOrTitle(line)) return;
    for (const rule of ID_RULES) {
      if (rule.re.test(line)) violations.push({ file: rel, line: i + 1, label: rule.label, text: line.trim().slice(0, 100) });
    }
  });
}

if (violations.length === 0) {
  console.log(`[OK] 仓库卫生检查通过：扫描 ${seen.size} 个文件，零违规。`);
} else {
  console.error(`[FAIL] 仓库卫生检查发现 ${violations.length} 处违规：`);
  for (const v of violations.slice(0, 80)) console.error(`  ${v.file}:${v.line}  ${v.label}  →  ${v.text}`);
  process.exitCode = 1;
}
