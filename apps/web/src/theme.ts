/**
 * MUI 主题（App 外壳专用）。
 * ---------------------------------------------------------------
 * 【红线】**不得硬编码任何颜色值** —— 全部取自 `@tripatlas/shared/styles`
 * 的 `BASE_TOKENS` / `PROTECTED_TOKENS`（唯一真源）。
 * 同源渲染器（`@tripatlas/shared/renderer`）用的是同一张令牌表，
 * 因此「App 外壳」与「行程内容」的配色天然一致，不会出现两套配色。
 */

import { createTheme, type Theme } from '@mui/material/styles';
import { BASE_TOKENS, tokensToCss } from '@tripatlas/shared/styles';

/**
 * 读取令牌值。
 *
 * @param name 令牌名（必须是 `BASE_TOKENS` 的键）
 * @returns 令牌值（字符串）
 */
export function token(name: keyof typeof BASE_TOKENS): string {
  return BASE_TOKENS[name];
}

/** 圆角（px 数值）。 */
export function tokenRadius(name: '--radius' | '--radius-sm' = '--radius'): number {
  return Number.parseInt(BASE_TOKENS[name], 10) || 0;
}

/** 全局 CSS 变量块（注入 `<style id="ta-tokens">`，供 Tailwind 的 `var(--…)` 使用）。 */
export const TOKENS_CSS: string = tokensToCss();

/** 中文字体栈（与渲染器一致，保证同一台设备上的观感一致）。 */
export const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

/** App 外壳主题。 */
export const appTheme: Theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: token('--accent'), contrastText: token('--card') },
    secondary: { main: token('--within'), contrastText: token('--card') },
    background: { default: token('--bg'), paper: token('--card') },
    text: { primary: token('--ink'), secondary: token('--sub') },
    divider: token('--line'),
    error: { main: token('--warn-ink'), contrastText: token('--card') },
    warning: { main: token('--city'), contrastText: token('--card') },
    info: { main: token('--air'), contrastText: token('--card') },
    success: { main: token('--road'), contrastText: token('--card') },
  },
  shape: { borderRadius: tokenRadius('--radius') },
  typography: {
    fontFamily: FONT_FAMILY,
    fontSize: 13,
    h1: { fontSize: '1.5rem', fontWeight: 700 },
    h2: { fontSize: '1.15rem', fontWeight: 700 },
    h3: { fontSize: '1rem', fontWeight: 700 },
    button: { textTransform: 'none', fontWeight: 600 },
  },
  components: {
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: { root: { borderRadius: tokenRadius('--radius-sm') } },
    },
    MuiPaper: {
      styleOverrides: { root: { backgroundImage: 'none' } },
    },
    MuiCard: {
      styleOverrides: { root: { border: `1px solid ${token('--line')}` } },
    },
    MuiChip: {
      styleOverrides: { root: { borderRadius: 999 } },
    },
    MuiTextField: {
      defaultProps: { size: 'small' },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: { borderRadius: tokenRadius('--radius-sm'), backgroundColor: token('--card') },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        root: { borderColor: token('--line') },
        head: { backgroundColor: token('--bg'), fontWeight: 700 },
      },
    },
    MuiTabs: {
      styleOverrides: { indicator: { height: 2 } },
    },
  },
});

export default appTheme;
