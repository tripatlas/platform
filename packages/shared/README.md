# @tripatlas/shared

tripatlas 的**统一数据契约 + 核心算法引擎 + 同源渲染器**（唯一真源）。

## 公开 API 面

| 子路径 | 内容 |
|---|---|
| `@tripatlas/shared` | 全部导出（推荐入口） |
| `@tripatlas/shared/types` | 行程域 / 记账域类型（两个**分离**的数据域） |
| `@tripatlas/shared/constants` | 枚举常量与合法性判定 |
| `@tripatlas/shared/contract` | 契约版本、数据区标记语法、骨架指纹、TemplateMeta |
| `@tripatlas/shared/styles` | 样式令牌（受保护配色契约 + L3 运行时覆盖） |
| `@tripatlas/shared/money` | 金额引擎 |
| `@tripatlas/shared/split` | 分摊与结算 |
| `@tripatlas/shared/phase` | 住宿基地 / 阶段推导 / 账单阶段归属 |
| `@tripatlas/shared/budget` | 预算估算汇总 |
| `@tripatlas/shared/renderer` | 同源渲染器（`renderer_version = 1.2`） |
| `@tripatlas/shared/live` | 行程执行投影：`planDayNodes` / `buildLiveNodes` / 时段字典（渲染器与宿主「记一笔」共用唯一排序/归属实现） |
| `@tripatlas/shared/parser` | 导入解析器 |
| `@tripatlas/shared/export` | 契约包 HTML 导出 |
| `@tripatlas/shared/migrate` | 旧格式迁移 |

## 三条硬约束

1. **零运行时平台依赖**：不加载任何 CDN / 地图 SDK，不在顶层触碰 `window` / `document`。
2. **地图与行程数据解耦**：渲染器只输出「容器占位 + 序列化数据 + 样式」，地图由前端 `MapView` / 导出页交互地图接管；导出 HTML 地图用户可见文案只有「地图 · N 个地点」。
3. **同源渲染**：App 内渲染与导出 HTML 使用**同一份**渲染实现（`renderTripHtml` / `renderTripFragment`）；运行时脚本以宿主根元素为界（`window.__tripRendererBoot(root, {state, actuals})`），同页多实例互不干扰；「实际记账」列机制在渲染器、列名/说明与数据由 Web 宿主注入，导出/分享产物不出现该列。

## 开发

```bash
npm run typecheck   # 类型检查
npm test            # Vitest（test/<module>/*.test.ts）
npm run build       # tsc → dist（ESM + .d.ts）
node scripts/extract-fixture.mjs   # 重新生成参考样例 fixture
```
