import { init, extract } from '../vendor/webxtract/webxtract.browser.mjs';

const weightsUrl = new URL('../vendor/webxtract/tiny.bin', import.meta.url).href;
const fixtureHtml = await fetch('./fixture.html').then((response) => response.text());
const fixtureDoc = new DOMParser().parseFromString(fixtureHtml, 'text/html');

const translations = new Map([
  ['Offline translation in the browser', '浏览器中的离线翻译'],
  ['What makes a readable layout?', '什么才能形成易读的排版？'],
  ['Offline translation keeps entirely on your device. This means that reading an article does not require sending its text to a remote service.', '离线翻译将内容完全留在你的设备上。这意味着阅读文章时无需把文本发送到远程服务。'],
  ['The reader first identifies the main article and removes navigation, sidebars, and repetitive footer links. The remaining paragraphs keep their original order.', '阅读器首先识别正文，并移除导航、侧栏和重复的页脚链接，其余段落保持原来的顺序。'],
  ['Inline formatting matters. A careful reader should still be able to distinguish emphasis, links, and code without losing the meaning of the sentence.', '行内格式很重要。仔细的读者仍应能区分强调、链接和代码，同时不丢失句子的含义。'],
  ['A useful bilingual layout places the original and the translation in a stable structure. It should not turn a simple article into a collection of unrelated boxes.', '良好的双语布局应让原文和译文处于稳定的结构中，不应把简单文章变成 没有关联的多个方框。'],
  ['Local processing also makes the experience available when the network is unavailable. The model and the extraction data are stored by the extension.', '本地处理还让网络不可用时也能阅读。模型和提取数据都由扩展保存。'],
  ['Consistent spacing and clear alignment help readers compare two languages. Headings, paragraphs, lists, and tables should remain recognizable after translation.', '一致的间距和清晰的对齐有助于比较两种语言。翻译后，标题、段落、列表和表格仍应保持可识别。'],
  ['Preserve the reading order', '保留阅读顺序'],
  ['Keep translation blocks aligned', '保持译文块对齐'],
  ['Avoid translating navigation chrome', '避免翻译导航元素'],
  ['Input', '输入'],
  ['Output', '输出'],
  ['Raw HTML', '原始 HTML'],
  ['Clean article', '干净的文章'],
  ['Inline formatting matters. A careful reader should still be able to distinguish bold, strong bold, italic, emphasis, deleted, struck, old text, localCode(), links, and code without losing the meaning of the sentence.', '行内格式很重要。仔细的读者应能区分粗体、斜体、删除线、行内代码、链接和代码，同时不丢失句子含义。'],
  ['Read the offline guide for details, or try the unsafe link only in this test fixture.', '请阅读离线指南获取详情；不安全链接仅用于这个测试页面。'],
  ['Structured content', '结构化内容'],
  ['Semantic containers keep the meaning of each kind of content.', '语义容器保留每种内容的含义'],
  ['Lists and definitions', '列表与定义'],
  ['Extract the article', '提取文章'],
  ['Translate each sentence', '翻译每句话'],
  ['Render the bilingual result', '呈现双语结果'],
  ['Original', '原文'],
  ['The source language remains visible.', '源语言内容仍然可见。'],
  ['Translation', '译文'],
  ['The target language is aligned with it.', '目标语言与原文对齐。'],
  ['Quotations and code', '引用与代码'],
  ['A good translation preserves the structure of the source.', '好的翻译会保留源内容的结构。'],
  ['Tables and media', '表格与媒体'],
  ['Extraction comparison', '提取效果对比'],
  ['Notes', '备注'],
  ['Shared note', '共享备注'],
  ['Local model', '本地模型'],
  ['Private reading', '私密阅读'],
  ['All processing stays offline', '所有处理均保持离线'],
  ['An image caption stays with the figure.', '图片说明会与图片一起保留'],
  ['Inline images can also remain in a paragraph. Small offline icon The alternative text remains readable.', '段落中的内联图片也会保留，替代文本仍然可读。'],
  ['Offline reading checklist', '离线阅读检查清单'],
  ['Use this checklist to verify that every semantic block survives the bilingual reader.', '使用这份检查清单验证每个语义块都能在双语阅读器中保留。'],
]);

const normalizedTranslations = new Map(
  [...translations].map(([source, translated]) => [self.OBTWebXtractReader.normalize(source), translated]),
);

function textOf(html) {
  return new DOMParser().parseFromString(String(html || ''), 'text/html').body.textContent.replace(/\s+/g, ' ').trim();
}

function translationFor(html) {
  const text = textOf(html);
  return normalizedTranslations.get(self.OBTWebXtractReader.normalize(text)) || `【固定译文】${text}`;
}

function makeList(block, translated) {
  const listType = ['ul', 'ol', 'dl'].includes(block.listType) ? block.listType : 'ul';
  const list = document.createElement(listType);
  for (const item of block.items || []) {
    const tag = listType === 'dl' ? (item.tag === 'dt' ? 'dt' : 'dd') : 'li';
    const itemEl = document.createElement(tag);
    if (translated) itemEl.textContent = translationFor(item.html);
    else itemEl.innerHTML = item.html;
    list.appendChild(itemEl);
  }
  return list;
}

function makeTable(block, translated) {
  const table = document.createElement('table');
  const rows = block.rows || [];
  const rowTypes = Array.isArray(block.rowTypes) ? block.rowTypes : [];
  const hasHead = !rowTypes.length && rows[0]?.length > 0 && rows[0].every((cell) => cell.header);
  const groups = new Map();
  const groupFor = (type) => {
    const normalized = ['head', 'body', 'foot'].includes(type) ? type : 'body';
    if (!groups.has(normalized)) {
      const group = document.createElement(normalized === 'head' ? 'thead' : normalized === 'foot' ? 'tfoot' : 'tbody');
      groups.set(normalized, group);
      table.appendChild(group);
    }
    return groups.get(normalized);
  };
  if (block.caption) {
    const caption = document.createElement('caption');
    if (translated) caption.textContent = translationFor(block.caption);
    else caption.innerHTML = block.caption;
    table.appendChild(caption);
  }
  rows.forEach((cells, rowIndex) => {
    const tr = document.createElement('tr');
    const parent = groupFor(rowTypes[rowIndex] || (rowIndex === 0 && hasHead ? 'head' : 'body'));
    for (const cell of cells) {
      const target = document.createElement(cell.header ? 'th' : 'td');
      target.colSpan = Math.max(1, Number(cell.colSpan) || 1);
      target.rowSpan = Math.max(1, Number(cell.rowSpan) || 1);
      if (['col', 'row', 'colgroup', 'rowgroup'].includes(cell.scope)) target.scope = cell.scope;
      if (translated) target.textContent = translationFor(cell.html);
      else target.innerHTML = cell.html;
      tr.appendChild(target);
    }
    parent.appendChild(tr);
  });
  return table;
}

function semanticContainer(block, className) {
  let el;
  if (block.type === 'h') el = document.createElement(`h${Math.min(6, Math.max(1, Number(block.level) || 1))}`);
  else if (block.type === 'quote') el = document.createElement('blockquote');
  else el = document.createElement('div');
  el.className = className;
  return el;
}

function appendStructuredBlock(fragment, block) {
  const pair = document.createElement('div');
  pair.className = `pair structured structured-${block.type}`;
  const original = document.createElement('div');
  original.className = 'orig';
  const translated = document.createElement('div');
  translated.className = 'tran';
  if (block.type === 'list') {
    original.appendChild(makeList(block, false));
    translated.appendChild(makeList(block, true));
  } else {
    original.appendChild(makeTable(block, false));
    translated.appendChild(makeTable(block, true));
  }
  pair.append(original, translated);
  fragment.appendChild(pair);
}

function appendBlock(fragment, block) {
  if (block.type === 'img') {
    const figure = document.createElement('figure');
    figure.className = 'blk-img';
    const image = document.createElement('img');
    image.src = block.src;
    image.alt = block.alt || '';
    figure.appendChild(image);
    if (block.alt) {
      const caption = document.createElement('figcaption');
      caption.textContent = block.alt;
      figure.appendChild(caption);
    }
    fragment.appendChild(figure);
    return;
  }
  if (block.type === 'pre') {
    const pre = document.createElement('pre');
    pre.className = 'blk-pre';
    if (block.code) {
      const code = document.createElement('code');
      code.textContent = new DOMParser().parseFromString(block.html, 'text/html').body.textContent;
      pre.appendChild(code);
    } else {
      pre.textContent = new DOMParser().parseFromString(block.html, 'text/html').body.textContent;
    }
    fragment.appendChild(pre);
    return;
  }
  if (block.type === 'list' || block.type === 'table') {
    appendStructuredBlock(fragment, block);
    return;
  }
  const pair = document.createElement('div');
  pair.className = 'pair';
  const original = semanticContainer(block, 'orig');
  original.innerHTML = block.html;
  const translated = semanticContainer(block, 'tran');
  translated.textContent = translationFor(block.html);
  pair.append(original, translated);
  fragment.appendChild(pair);
}

async function main() {
  await init(weightsUrl);
  const result = await extract(fixtureHtml, {
    url: 'https://example.test/offline-translation',
    trace: true,
    weightsUrl,
  });
  const data = self.OBTWebXtractReader.toReaderData(result, null, fixtureDoc);
  if (!data) throw new Error('webxtract 未返回可阅读的正文');

  document.getElementById('original-page').innerHTML = fixtureDoc.body.innerHTML;
  document.getElementById('reader-title').textContent = data.title;
  document.getElementById('reader-meta').textContent = `${data.byline || '未署名'} · ${data.method} · ${data.blocks.length} 个块`;
  document.getElementById('status').textContent = `提取成功 · ${data.blocks.length} 个块`;
  const fragment = document.createDocumentFragment();
  data.blocks.forEach((block) => appendBlock(fragment, block));
  document.getElementById('content').appendChild(fragment);
  window.__prototype = { result, data };
  console.log('webxtract prototype', { result, data });
}

main().catch((error) => {
  const box = document.getElementById('error');
  box.hidden = false;
  box.textContent = String(error.stack || error.message || error);
  document.getElementById('status').textContent = '提取失败';
  console.error(error);
});
