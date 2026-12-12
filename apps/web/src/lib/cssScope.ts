/**
 * CSS 作用域隔离器。
 * ---------------------------------------------------------------
 * 【为什么需要】
 * 同源渲染器（`@tripatlas/shared/renderer`）自持一份固定的 `renderer.css`，
 * 其中包含 `table` / `th` / `td` / `.panel` / `.tab` / `.chip` 等**通用选择器**。
 * 若把这份 CSS 原样注入宿主页面，会污染 MUI / Tailwind 的样式
 * （例如 `table{width:100%;table-layout:fixed;font-size:10.5px}` 会毁掉所有 MUI 表格）。
 *
 * 【做法】
 * 把渲染器 CSS 的每一条选择器加上宿主作用域前缀（如 `.trip-render-host`），
 * **规则内容一字不改**，因此渲染结果与导出的 HTML 逐像素一致，
 * 同时渲染器样式不会泄漏到 App 外壳。
 *
 * `html` / `body` 会被替换为作用域选择器本身（而不是被前缀），
 * 否则 `body{font-size:13px}` 这类规则会污染整个应用。
 * 渲染器的「收起侧栏」依赖 `body.collapsed`，由 `TripSurface` 把
 * `document.body` 的 class 变化镜像到宿主元素上（见 `mirrorBodyClass`）。
 */

/** 找到与 `open` 处 `{` 匹配的 `}` 的下标。 */
function findMatchingBrace(css: string, open: number): number {
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return css.length - 1;
}

/** 按顶层逗号切分选择器列表（忽略括号内的逗号）。 */
function splitSelectorList(prelude: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of prelude) {
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
}

/** 给单条选择器加作用域。 */
function scopeSelector(selector: string, scope: string): string {
  let s = selector.trim();
  if (!s) return scope;
  // `html` / `body` 开头 → 替换为作用域本身（不重复加前缀）
  s = s.replace(/^(html|body)(?![a-zA-Z0-9_-])/, scope);
  if (s.startsWith(scope)) return s;
  return `${scope} ${s}`;
}

/**
 * 给一段 CSS 加上作用域。
 *
 * @param css 原始 CSS
 * @param scope 作用域选择器（如 `.trip-render-host`）
 */
export function scopeCss(css: string, scope: string): string {
  let out = '';
  let index = 0;
  while (index < css.length) {
    const braceIndex = css.indexOf('{', index);
    if (braceIndex === -1) {
      out += css.slice(index);
      break;
    }
    const prelude = css.slice(index, braceIndex);
    const end = findMatchingBrace(css, braceIndex);
    const body = css.slice(braceIndex + 1, end);
    const trimmed = prelude.trim();

    if (trimmed.startsWith('@media') || trimmed.startsWith('@supports')) {
      // 条件规则 → 递归处理内部
      out += `${prelude}{${scopeCss(body, scope)}}`;
    } else if (trimmed.startsWith('@')) {
      // @keyframes / @font-face / @page 等 → 原样保留
      out += `${prelude}{${body}}`;
    } else {
      const scoped = splitSelectorList(prelude)
        .map((part) => scopeSelector(part, scope))
        .join(',');
      out += `${scoped}{${body}}`;
    }
    index = end + 1;
  }
  return out;
}

/**
 * 宿主布局修正。
 *
 * 渲染器 CSS 为「整页应用」设计（`#app{height:100vh}`、`#side{height:100vh}`），
 * 在 App 内它被嵌进一个定高容器，因此需要按宿主高度重排。
 * **这些规则只影响尺寸，不影响任何内容与配色。**
 */
export const HOST_LAYOUT_CSS = `
#app{height:100%;min-height:0}
#side{height:100%;max-height:100%}
#map{height:100%;min-height:0}
`;

/**
 * 宿主布局修正（已加作用域）。
 * @param scope 作用域选择器
 */
export function hostLayoutCss(scope: string): string {
  return scopeCss(HOST_LAYOUT_CSS, scope);
}
