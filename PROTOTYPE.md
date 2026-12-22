# WebXtract 阅读模式原型

这是一个本地、可回退的阅读模式实验版本，不是已发布版本。

## 包含内容

- `vendor/webxtract/`：webxtract v0.0.3 浏览器构建和本地 `tiny.bin` 权重（MIT）。
- `src/background/webxtract-reader.js`：Service Worker 中懒加载 webxtract，并通过本地扩展 URL 读取权重。
- `src/content/webxtract-reader.js`：把 webxtract 的 trace 块映射回原 DOM/Readability Blocks。webxtract 本身返回的是纯文本 `bodyText` 和 `trace.blocks`，不是 Markdown；适配器负责恢复 HTML 语义。
- 当前适配器支持：`h1`–`h6`、`strong/b`、`em/i`、`del/s/strike`、行内 `code`、`pre`、`ul/ol/li`、`dl/dt/dd`、`blockquote`、安全的 `a[href]`，以及表格的 `caption/thead/tbody/tfoot/tr/th/td`、`colSpan/rowSpan/scope`。
- DOM 图片会恢复为独立 `img` 块（含 alt/figcaption），不把 `<img>` 或 `<br>` 塞给 Bergamot 的 HTML 翻译器；段落内的 alt 文本仍会保留。
- `src/reader/reader.js`：标题和引用使用真实的语义容器，列表支持 `dl/dt/dd`，表格保留行分组、跨列和标题属性；译文按句或按列表项/单元格进入翻译队列。
- `src/content/article-extractor.js` 和 `src/content/text-collector.js`：fallback 的内联白名单同步支持删除线、行内代码和安全链接。
- 设置页「阅读模式正文提取」：可在 `webxtract` 和 `readability` 间切换。
- `prototype/`：不依赖翻译模型的本地 contrast 页面、真实 reader demo 和 adapter 测试页。

## 本地查看效果

在扩展根目录启动静态服务器：

```bash
python -m http.server 8765 --bind 127.0.0.1
```

打开：

- contrast 预览：http://127.0.0.1:8765/prototype/
- 真实 reader.js 本地 demo：http://127.0.0.1:8765/prototype/reader-demo.html
- content-script 适配器测试：http://127.0.0.1:8765/prototype/extension-test.html

预览使用固定中文译文，只验证提取和排版，不验证 Bergamot 翻译质量。测试夹具覆盖上述全部标签，包括安全链接和危险 `javascript:` 链接、复杂表格、定义列表、引用、代码块和图片。

## 扩展检查与打包

```bash
node tools/check.mjs
node tools/package.mjs
```

打包产物位于 `dist/`。可在本地 Chrome/Edge 的开发者模式下加载解压目录进行真机测试；本原型没有执行商店发布或线上部署。

## 当前边界

- webxtract 返回的 `bodyBlockIds` 是它内部解析树的 ID，不是浏览器 DOM selector；当前版本通过标准化文本匹配原块，匹配失败时使用安全的纯文本块。
- 首个文章 `h1` 可能被 webxtract 识别为标题元数据；正文中的其他 `h1` 和 `h2`–`h6` 会保留为语义标题块。
- 列表和表格会逐项/逐单元格进入翻译队列；嵌套列表、复杂跨行表格和多表格页面的自动匹配仍可能需要人工校准。
- 已覆盖普通 `div` 容器中的表格，以及 `li` 内嵌 `p/div` 导致的 webxtract trace 标签变化；Readability/fallback 也会尽量保留 `ul/ol/dl` 和 `table`，极端嵌套结构仍可能需要人工校准。
- 整页原位双语注入器没有改动；这个版本专注于 阅读模式。
- Firefox 和真机扩展加载尚未在本次验证中覆盖。
