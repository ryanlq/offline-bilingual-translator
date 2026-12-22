/**
 * Service Worker 中的 webxtract 阅读提取入口。
 * 使用浏览器构建，权重随扩展包本地分发，提取过程不发送网页内容到网络。
 */

let modulePromise = null;
let weightsPromise = null;

async function loadModule() {
	if (!modulePromise) {
		modulePromise = import('../../vendor/webxtract/webxtract.browser.mjs').catch((error) => {
			modulePromise = null;
			throw error;
		});
	}
	return modulePromise;
}

async function loadWeights(module, weightsUrl) {
	if (!weightsPromise) {
		weightsPromise = module.init(weightsUrl).catch((error) => {
			weightsPromise = null;
			throw error;
		});
	}
	return weightsPromise;
}

export async function extractWebXtract({ html, url } = {}) {
	if (typeof html !== 'string' || !html.trim()) {
		throw new Error('webxtract 需要非空 HTML');
	}
	const weightsUrl = chrome.runtime.getURL('vendor/webxtract/tiny.bin');
	const module = await loadModule();
	await loadWeights(module, weightsUrl);
	return module.extract(html, { url: url || null, trace: true, weightsUrl });
}
