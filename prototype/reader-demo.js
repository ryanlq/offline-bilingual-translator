import { init, extract } from '../vendor/webxtract/webxtract.browser.mjs';

const weightsUrl = new URL('../vendor/webxtract/tiny.bin', import.meta.url).href;
const storage = new Map();
const settings = {
  readerStyle: 'columns',
  readerTheme: 'light',
  readerFontSize: 18,
  translateDirection: 'enzh',
  readerExtractor: 'webxtract',
};

function plainText(html) {
  return new DOMParser().parseFromString(String(html || ''), 'text/html').body.textContent.replace(/\s+/g, ' ').trim();
}

const sentenceTranslations = new Map(
  Object.entries({
    'Offline translation in the browser': '浏览器中的离线翻译',
    'What makes a readable layout?': '什么才能形成易读的排版？',
    'Offline translation keeps entirely on your device.': '离线翻译将内容完全留在你的设备上。',
    'This means that reading an article does not require sending its text to a remote service.': '这意味着阅读文章时无需把文本发送到远程服务。',
    'The reader first identifies the main article and removes navigation, sidebars, and repetitive footer links.': '阅读器首先识别正文，并移除导航、侧栏和重复的页脚链接。',
    'The remaining paragraphs keep their original order.': '其余段落保持原来的顺序。',
    'Inline formatting matters.': '行内格式很重要。',
    'A careful reader should still be able to distinguish emphasis, links, and code without losing the meaning of the sentence.': '仔细的读者仍应能区分强调、链接和代码，同时不丢失句子的含义。',
    'A useful bilingual layout places the original and the translation in a stable structure.': '良好的双语布局应让原文和译文处于稳定的结构中。',
    'It should not turn a simple article into a collection of unrelated boxes.': '它不应把简单文章变成没有关联的多个方框。',
    'Local processing also makes the experience available when the network is unavailable.': '本地处理还让网络不可用时也能阅读。',
    'The model and the extraction data are stored by the extension.': '模型和提取数据都由扩展保存。',
    'Consistent spacing and clear alignment help readers compare two languages.': '一致的间距和清晰的对齐有助于比较两种语言。',
    'Headings, paragraphs, lists, and tables should remain recognizable after translation.': '翻译后，标题、段落、列表和表格仍应保持可识别。',
    'Preserve the reading order': '保留阅读顺序',
    'Keep translation blocks aligned': '保持译文块对齐',
    'Avoid translating navigation chrome': '避免翻译导航元素',
    'Input': '输入',
    'Output': '输出',
    'Raw HTML': '原始 HTML',
    'Clean article': '干净的文章',
    'A careful reader should still be able to distinguish bold, strong bold, italic, emphasis, deleted, struck, old text, localCode(), links, and code without losing the meaning of the sentence.': '仔细的读者应能区分粗体、斜体、删除线、行内代码、链接和代码，同时不丢失句子含义。',
    'Read the offline guide for details, or try the unsafe link only in this test fixture.': '请阅读离线指南获取详情；不安全链接仅用于这个测试页面。',
    'Structured content': '结构化内容',
    'Semantic containers keep the meaning of each kind of content.': '语义容器保留每种内容的含义。',
    'Lists and definitions': '列表与定义',
    'Extract the article': '提取文章',
    'Translate each sentence': '翻译每句话',
    'Render the bilingual result': '呈现双语结果',
    'Original': '原文',
    'The source language remains visible.': '源语言内容仍然可见。',
    'Translation': '译文',
    'The target language is aligned with it.': '目标语言与原文对齐。',
    'Quotations and code': '引用与代码',
    'A good translation preserves the structure of the source.': '好的翻译会保留源内容的结构。',
    'Tables and media': '表格与媒体',
    'Extraction comparison': '提取效果对比',
    'Notes': '备注',
    'Shared note': '共享备注',
    'Local model': '本地模型',
    'Private reading': '私密阅读',
    'All processing stays offline': '所有处理均保持离线',
    'An image caption stays with the figure.': '图片说明会与图片一起保留。',
    'Inline images can also remain in a paragraph.': '段落中的内联图片也会保留。',
    'The alternative text remains readable.': '替代文本仍然可读。',
    'Small offline icon The alternative text remains readable.': '小离线图标。替代文本仍然可读。',
    'Offline reading checklist': '离线阅读检查清单',
    'Use this checklist to verify that every semantic block survives the bilingual reader.': '使用这份检查清单验证每个语义块都能在双语阅读器中保留。',
  }).map(([source, translated]) => [self.OBTWebXtractReader.normalize(source), translated]),
);

function fixedTranslation(html) {
  const text = plainText(html);
  return sentenceTranslations.get(self.OBTWebXtractReader.normalize(text)) || `【固定译文】${text}`;
}

function storageGet(key) {
  if (key === 'settings') return Promise.resolve({ settings });
  if (typeof key === 'string') return Promise.resolve({ [key]: storage.get(key) });
  if (key && typeof key === 'object') return Promise.resolve(key);
  return Promise.resolve(Object.fromEntries(storage));
}

globalThis.chrome = {
  storage: {
    local: {
      get: storageGet,
      set: async (values) => {
        for (const [key, value] of Object.entries(values)) storage.set(key, value);
      },
      remove: async (key) => { storage.delete(key); },
    },
    onChanged: { addListener() {} },
  },
  runtime: {
    getURL: (path) => new URL(`../${path}`, import.meta.url).href,
    onMessage: { addListener() {}, removeListener() {} },
    sendMessage: async (message) => {
      const channel = message?.channel || '';
      let result = {};
      if (channel === 'rpc:call:translate:texts') {
        result = (message.payload?.texts || []).map((text) => fixedTranslation(text));
      } else if (channel === 'rpc:call:dict:status') {
        result = { installed: false };
      }
      return { channel: 'rpc:resp:', id: message?.id, result };
    },
    connect: () => { throw new Error('demo has no keepalive port'); },
  },
  tabs: {
    query: async () => [],
    get: async () => { throw new Error('demo'); },
    update: async () => {},
    remove: async () => {},
    create: async () => {},
  },
};

try {
  const fixtureHtml = await fetch('./fixture.html').then((response) => response.text());
  const fixtureDoc = new DOMParser().parseFromString(fixtureHtml, 'text/html');
  await init(weightsUrl);
  const result = await extract(fixtureHtml, {
    url: 'https://example.test/offline-translation',
    trace: true,
    weightsUrl,
  });
  const data = self.OBTWebXtractReader.toReaderData(result, null, fixtureDoc);
  if (!data) throw new Error('No readable blocks');
  storage.set('reader:demo', data);
  window.__readerDemo = { result, data };
  history.replaceState(null, '', '#reader:demo');
  await import('../src/reader/reader.js');
} catch (error) {
  window.__readerDemoError = String(error.stack || error.message || error);
  const box = document.getElementById('error');
  box.style.display = 'block';
  box.textContent = window.__readerDemoError;
  console.error(error);
}
