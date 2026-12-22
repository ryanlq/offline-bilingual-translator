import { init, extract } from '../vendor/webxtract/webxtract.browser.mjs';

const frame = document.getElementById('frame');
const output = document.getElementById('output');

async function waitForFixture() {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const doc = frame.contentDocument;
    const href = frame.contentWindow?.location?.href || '';
    if (doc?.readyState === 'complete' && /\/fixture\.html(?:[?#]|$)/.test(href)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('fixture iframe did not become ready');
}

function loadScript(doc, src) {
  return new Promise((resolve, reject) => {
    const script = doc.createElement('script');
    script.src = new URL(src, frame.src).href;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    doc.head.appendChild(script);
  });
}

async function main() {
  await waitForFixture();
  const win = frame.contentWindow;
  const doc = frame.contentDocument;
  let settings = { readerExtractor: 'webxtract' };
  win.chrome = {
    storage: {
      local: {
        get: (_key, callback) => callback?.({ settings }),
        set: async () => {},
      },
    },
    runtime: {
      onMessage: { addListener() {}, removeListener() {} },
    },
  };

  for (const src of [
    '/src/content/shared.js',
    '/vendor/readability/Readability.js',
    '/vendor/readability/Readability-readerable.js',
    '/src/content/text-collector.js',
    '/src/content/webxtract-reader.js',
    '/src/content/article-extractor.js',
  ]) {
    await loadScript(doc, src);
  }

  const weightsUrl = new URL('../vendor/webxtract/tiny.bin', import.meta.url).href;
  await init(weightsUrl);
  const html = await fetch('./fixture.html').then((response) => response.text());
  const webResult = await extract(html, {
    url: 'https://example.test/offline-translation',
    trace: true,
    weightsUrl,
  });
  win.OBT.rpcCall = async () => webResult;

  const baseline = win.OBT.extractReadabilityArticle();
  const web = await win.OBT.extractArticle();

  win.OBT.rpcCall = async () => { throw new Error('intentional fallback test'); };
  const fallback = await win.OBT.extractArticle();

  settings = { readerExtractor: 'readability' };
  const readability = await win.OBT.extractArticle();

  const summary = (value) => ({
    ok: value?.ok,
    method: value?.data?.method,
    title: value?.data?.title,
    blocks: value?.data?.blocks?.map((block) => ({
      type: block.type,
      text: String(block.html || block.alt || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90),
    })),
    error: win.__obtWebXtractError || null,
  });
  const report = {
    baseline: summary(baseline),
    web: summary(web),
    fallback: summary(fallback),
    readability: summary(readability),
  };
  window.__extensionTest = report;
  output.textContent = JSON.stringify(report, null, 2);
  console.log(report);
}

main().catch((error) => {
  window.__extensionTestError = String(error.stack || error.message || error);
  output.textContent = window.__extensionTestError;
  console.error(error);
});
