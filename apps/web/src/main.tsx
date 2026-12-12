/**
 * 应用入口。
 * ---------------------------------------------------------------
 * 启动顺序：
 * 1. 注入全局样式令牌（`:root{…}`）—— 值来自 `@tripatlas/shared/styles`
 *    的 `BASE_TOKENS`，**不在 CSS 文件里硬编码颜色**；
 * 2. 挂载 React 根节点。
 */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { TOKENS_CSS } from './theme';
import './styles/global.css';

/** 注入全局令牌样式（幂等）。 */
function injectTokens(): void {
  if (document.getElementById('ta-tokens')) return;
  const style = document.createElement('style');
  style.id = 'ta-tokens';
  style.textContent = TOKENS_CSS;
  document.head.appendChild(style);
}

injectTokens();

const container = document.getElementById('root');
if (!container) throw new Error('缺少 #root 容器，无法挂载应用');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
