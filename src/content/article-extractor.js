/**
 * 双语阅读模式 · 正文提取器
 *
 * 主路径：Mozilla Readability（火狐阅读模式同款解析器，按需注入 vendor/readability/*），
 * 输出经白名单净化为受限段落片段；降级路径：复用叶子块收集器（collectParagraphs）。
 *
 * 由后台通过 chrome.scripting.executeScript 按需注入本文件后调用 OBT.extractArticle()。
 * 仅在注入瞬间存在，不随所有页面常驻（解析器 90KB 不进普通页面）。
 */

(function () {
	'use strict';

	const OBT = (self.OBT = self.OBT || {});
	if (!OBT) return;

	/** 阅读视图保留的内联标签（译文与原文共用同一白名单口径） */
	const INLINE_KEEP = new Set([
		'a', 'b', 'strong', 'i', 'em', 'u', 'span', 'small', 'sub', 'sup', 'abbr', 'code', 'br',
		'del', 's', 'strike',
	]);

	function escapeHtml(text) {
		return String(text)
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;');
	}

	function linkAttribute(el) {
		const raw = String(el.getAttribute('href') || '').trim();
		if (!raw) return '';
		try {
			const url = new URL(raw, document.location.href);
			if (!/^https?:$/.test(url.protocol) && url.protocol !== 'mailto:') return '';
			return ` href="${url.href.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;
		} catch {
			return '';
		}
	}

	/** 把元素序列化为白名单内联片段（剥离 img 与其它标签，保字） */
	function cleanFragment(el) {
		const parts = [];
		const walk = (node) => {
			for (const child of node.childNodes) {
				if (child.nodeType === Node.TEXT_NODE) {
					parts.push(escapeHtml(child.nodeValue));
					continue;
				}
				if (child.nodeType !== Node.ELEMENT_NODE) continue;
				const tag = child.tagName.toLowerCase();
				if (tag === 'br') {
					parts.push(' ');
					continue;
				}
				// img 本体在段落里不保留，但 alt 说明文字是正文的一部分（与整页模式口径一致）
				if (tag === 'img') {
					const alt = (child.getAttribute('alt') || '').trim();
					if (alt) parts.push(` ${escapeHtml(alt)} `);
					continue;
				}
				if (INLINE_KEEP.has(tag)) {
					parts.push(`<${tag}${tag === 'a' ? linkAttribute(child) : ''}>`);
					walk(child);
					parts.push(`</${tag}>`);
				} else {
					walk(child);
				}
			}
		};
		walk(el);
		return parts.join(' ').replace(/\s+/g, ' ').trim();
	}

	function blockText(block) {
		if (block.type === 'list') {
			return (block.items || []).map((item) => String(item.html || '').replace(/<[^>]*>/g, ' ')).join(' ');
		}
		if (block.type === 'table') {
			return [
				String(block.caption || '').replace(/<[^>]*>/g, ' '),
				...(block.rows || []).flat().map((cell) => String(cell.html || '').replace(/<[^>]*>/g, ' ')),
			].filter(Boolean).join(' ');
		}
		return String(block.html || '').replace(/<[^>]*>/g, ' ');
	}

	function listBlockFromElement(listEl) {
		const tag = listEl.tagName.toLowerCase();
		const isDefinitionList = tag === 'dl';
		const items = Array.from(listEl.children)
			.filter((el) => isDefinitionList ? ['DT', 'DD'].includes(el.tagName) : el.tagName === 'LI')
			.map((el) => ({
				tag: isDefinitionList ? el.tagName.toLowerCase() : 'li',
				html: cleanFragment(el),
			}))
			.filter((item) => item.html.replace(/<[^>]*>/g, '').trim());
		if (!items.length) return null;
		return {
			type: 'list',
			listType: isDefinitionList ? 'dl' : tag === 'ol' ? 'ol' : 'ul',
			items,
		};
	}

	function tableBlockFromElement(tableEl) {
		const sourceRows = Array.from(tableEl.rows || []).filter((row) => row.cells?.length);
		const rows = sourceRows.map((row) => Array.from(row.cells || []).map((cell) => ({
			html: cleanFragment(cell),
			header: cell.tagName === 'TH',
			colSpan: cell.colSpan || 1,
			rowSpan: cell.rowSpan || 1,
			scope: cell.getAttribute('scope') || '',
		})));
		const rowTypes = sourceRows.map((row) => {
			const parent = row.parentElement?.tagName.toLowerCase();
			return parent === 'thead' ? 'head' : parent === 'tfoot' ? 'foot' : 'body';
		});
		const captionEl = Array.from(tableEl.children).find((el) => el.tagName === 'CAPTION');
		return rows.length ? {
			type: 'table',
			rows,
			rowTypes,
			caption: captionEl ? cleanFragment(captionEl) : '',
		} : null;
	}

	function hasMeaningfulText(html) {
		const text = html.replace(/<[^>]*>/g, ' ');
		if (!text || text.trim().length < 2) return false;
		return /[a-zA-Z]{2,}/.test(text) || /[\u4e00-\u9fff\u3040-\u30ff]/.test(text);
	}

	/** 从 Readability 输出的 content HTML 收集有序段落/标题/图片块 */
	function harvestBlocks(contentHtml, baseUrl) {
		const doc = new DOMParser().parseFromString(`<body>${contentHtml}</body>`, 'text/html');
		const body = doc.body;
		const out = [];
		const taken = new WeakSet();

		const abs = (src) => {
			try {
				return new URL(src, baseUrl).toString();
			} catch {
				return null;
			}
		};

		const pushImg = (img) => {
			const src = abs(img.getAttribute('src') || '');
			if (!src || src.startsWith('data:') || taken.has(img)) return;
			taken.add(img);
			const alt = (img.getAttribute('alt') || '').trim();
			out.push({ type: 'img', src, alt });
		};

		const visit = (el) => {
			for (const child of el.children) {
				const tag = child.tagName.toLowerCase();

				if (tag === 'img') {
					pushImg(child);
					continue;
				}
				if (tag === 'figure' || tag === 'picture') {
					const img = child.querySelector('img');
					if (img) pushImg(img);
					const cap = child.querySelector('figcaption');
					if (cap && !taken.has(cap)) {
						const html = cleanFragment(cap);
						if (hasMeaningfulText(html)) out.push({ type: 'p', html });
						taken.add(cap);
					}
					continue;
				}

				const structured = ['ul', 'ol', 'dl'].includes(tag)
					? listBlockFromElement(child)
					: tag === 'table' ? tableBlockFromElement(child) : null;
				if (structured) {
					if (taken.has(child)) continue;
					taken.add(child);
					child.querySelectorAll('li, dt, dd, td, th, tr, thead, tbody, tfoot, caption').forEach((node) => taken.add(node));
					if (blockText(structured).trim()) out.push(structured);
					child.querySelectorAll('img').forEach(pushImg);
					continue;
				}

				const isHeading = /^h[1-6]$/.test(tag);
				// pre（代码块）单独成块：保留原文不翻译，阅读模式按代码样式渲染
				if (tag === 'pre') {
					if (taken.has(child)) continue;
					taken.add(child);
					const html = cleanFragment(child);
					if (hasMeaningfulText(html)) out.push({ type: 'pre', html });
					continue;
				}
				const isPara = ['p', 'li', 'blockquote', 'figcaption', 'dt', 'dd'].includes(tag);
				const isQuote = tag === 'blockquote';
				if (isHeading || isPara) {
					if (taken.has(child)) continue;
					taken.add(child);
					const html = cleanFragment(child);
					if (hasMeaningfulText(html)) {
						out.push({ type: isHeading ? 'h' : isQuote ? 'quote' : 'p', html, level: isHeading ? Number(tag[1]) : 0 });
					}
					continue;
				}

				// 容器节点：下钻；自身若带少量直接文本（如 div>text），兜底收集
				if (child.children.length) {
					visit(child);
					taken.add(child);
				} else {
					const html = cleanFragment(child);
					if (hasMeaningfulText(html)) out.push({ type: 'p', html });
				}
			}
		};

		visit(body);
		return out;
	}

	/** 降级路径：叶子块收集（collectParagraphs）+ 内联片段；rootDoc: 在干净克隆文档上收集（避开翻译宿主标记） */
	function harvestFallback(rootDoc) {
		if (typeof OBT.collectParagraphs !== 'function') return []; // text-collector 未注入时降级不可用
		// 克隆文档可能带整页翻译的宿主与标记：剥除后再收集（克隆本身即弃，可原地改）
		if (rootDoc) {
			rootDoc.querySelectorAll('[data-obt-host]').forEach((n) => n.remove());
			rootDoc.querySelectorAll('[data-obt-original]').forEach((n) => n.removeAttribute('data-obt-original'));
			// 导航类容器降噪：页首导航/页脚链接墙/侧栏目录不是阅读内容，
			// 降级全量收集前剔除（借鉴 Defuddle 的选择器策略）。
			// 保守例外：内部含 article 的容器可能是某些站点的正文壳，不删。
			rootDoc
				.querySelectorAll('nav, footer, aside, [role="navigation"], #sidebar, .sidebar')
				.forEach((n) => {
					if (!n.isConnected || n.querySelector('article')) return;
					n.remove();
				});
			// 纯链接列表降噪：目录/标签云/相关文章清单（li ≥ 3 且几乎全是链接文本）。
			// 保护例外：含 article/标题/媒体/代码/表格的列表可能是“链接即内容”的
			// 条目型正文（新闻索引、链接合集），不删。
			rootDoc.querySelectorAll('ul, ol').forEach((list) => {
				if (!list.isConnected || list.querySelector('article, h1, h2, h3, h4, h5, h6, img, pre, table, video')) return;
				if (list.querySelectorAll(':scope > li').length < 3) return;
				const allLen = (list.textContent || '').replace(/\s+/g, '').length;
				if (!allLen) return;
				let linkLen = 0;
				list.querySelectorAll('a').forEach((a) => {
					linkLen += (a.textContent || '').replace(/\s+/g, '').length;
				});
				if (linkLen / allLen >= 0.85) list.remove();
			});
		}
		// includeCode：阅读模式需要代码块（翻译链路默认跳过）
		const paragraphs = OBT.collectParagraphs({ rootDoc: rootDoc || null, includeCode: true });
		const mapElement = ({ element }) => {
			const tag = element.tagName.toLowerCase();
			const html = OBT.__collectHtml(element);
			if (/^h[1-6]$/.test(tag)) {
				return { type: 'h', html, level: Number(tag[1]) };
			}
			// 代码块：pre 标签，或代码密集容器（新版文档站用 div>code 渲染代码，无 pre
			// 元素——按 code 文本占比识别，让阅读模式按代码样式渲染）。
			// html 用 textContent：collectHtml 会折叠空白，代码缩进与换行不能丢
			if (tag === 'pre' || codeDensity(element) > 0.6) {
				const raw = ((element.innerText || element.textContent || '') + '\n').slice(0, 20000);
				return { type: 'pre', html: raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), level: 0 };
			}
			if (tag === 'blockquote') return { type: 'quote', html, level: 0 };
			if (['li', 'dt', 'dd'].includes(tag)) {
				return {
					type: 'list',
					listType: tag === 'li' ? (element.closest('ol') ? 'ol' : 'ul') : 'dl',
					items: [{ tag, html }],
				};
			}
			return { type: 'p', html, level: 0 };
		};

		// collectParagraphs 只返回叶子元素；在这里将连续的列表项/单元格聚回原容器。
		const consumed = new WeakSet();
		const out = [];
		for (const paragraph of paragraphs) {
			const { element } = paragraph;
			if (consumed.has(element)) continue;
			const tableEl = element.closest('table');
			if (tableEl) {
				const tableBlock = tableBlockFromElement(tableEl);
				if (tableBlock) {
					out.push(tableBlock);
					for (const candidate of paragraphs) {
						if (tableEl.contains(candidate.element)) consumed.add(candidate.element);
					}
					continue;
				}
			}
			let listEl = element.closest('ul, ol, dl');
			if (listEl) {
				// 嵌套列表时优先保留最外层容器，避免内层和外层重复输出。
				for (let parent = listEl.parentElement; parent; parent = parent.parentElement) {
					if (['UL', 'OL', 'DL'].includes(parent.tagName)) listEl = parent;
				}
				const listBlock = listBlockFromElement(listEl);
				if (listBlock) {
					out.push(listBlock);
					for (const candidate of paragraphs) {
						if (listEl.contains(candidate.element)) consumed.add(candidate.element);
					}
					continue;
				}
			}
			out.push(mapElement(paragraph));
		}
		return out;
	}

	// 块内 code 文本占比（代码密集检测）
	function codeDensity(el) {
		const text = (el.textContent || '').replace(/\s+/g, '');
		if (text.length < 40) return 0;
		let codeLen = 0;
		el.querySelectorAll('code').forEach((c) => {
			codeLen += (c.textContent || '').replace(/\s+/g, '').length;
		});
		return codeLen / text.length;
	}

	// docs 轨：文档页不经过 Readability，直接在主内容容器上做叶子块收集。
	// 文档页正文特征明确（main/article 容器 + 标题/段落/代码交替），容器收集
	// 结构零丢失；Readability 反而可能丢代码块（如 MDN 的 div>code 代码）。
	// 产出不足时返回 null，由调用方落回 Readability 文章轨。
	function tryDocsTrack() {
		try {
			const root = document.querySelector('main') || document.querySelector('article') || document.querySelector('[role="main"]');
			if (!root) return null;
			const clone = root.cloneNode(true);
			// harvestFallback 需要有 body 的 Document：把容器挂进独立文档再收集（可复用其降噪）
			const wrap = new DOMParser().parseFromString('<body></body>', 'text/html');
			wrap.body.appendChild(clone);
			const blocks = harvestFallback(wrap);
			const textBlocks = blocks.filter((b) => b.type !== 'img');
			const hasBody = textBlocks.some((b) => blockText(b).length > 80);
			// 验证：块数足够且有正文长块才算成功
			if (textBlocks.length >= 5 && hasBody) {
				const textLength = textBlocks.reduce((sum, b) => sum + blockText(b).length, 0);
				return {
					ok: true,
					data: {
						title: document.title || '未命名页面',
						byline: '',
						siteName: document.location.hostname,
						sourceUrl: document.location.href,
						lang: document.documentElement.lang || '',
						method: 'docs',
						capturedAt: Date.now(),
						blocks,
						textLength,
					},
				};
			}
		} catch {
			// docs 轨失败：落回文章轨
		}
		return null;
	}

	/**
	 * 提取当前页面正文，产出阅读视图数据包
	 * @returns {{ok: boolean, reason?: string, data?: object}} data 直接作为阅读视图数据包
	 */
	OBT.extractReadabilityArticle = function () {
		let parsed = null;
		let method = 'readability';

		// ===== Extraction Router =====
		// docs 轨：文档页特征（main/article 容器内 pre 元素或代码密集块 ≥ 2）
		// 直接容器收集，保住代码块结构（Readability 会把 div>code 代码块漏掉）
		try {
			const root = document.querySelector('main') || document.querySelector('article') || document.querySelector('[role="main"]');
			if (root) {
				const codeSignals = root.querySelectorAll('pre').length;
				let dense = 0;
				root.querySelectorAll('div, section').forEach((d) => {
					if (d.closest('pre') || dense > 8) return;
					if (codeDensity(d) > 0.6) dense++;
				});
				if (codeSignals + dense >= 2) {
					const docsResult = tryDocsTrack();
					if (docsResult) return docsResult;
				}
			}
		} catch {
			// 分类失败：走文章轨
		}

		try {
			// 克隆文档：避免 Readability 改动真实 DOM；顺带剥离本扩展注入的译文宿主。
			// 不用 isProbablyReaderable 门控（启发式偏保守，简单文章页会被误判），
			// 直接尝试 parse，失败/产出过少时走降级路径。
			const doc = document.cloneNode(true);
			doc.querySelectorAll('[data-obt-host]').forEach((n) => n.remove());
			doc.querySelectorAll('[data-obt-original]').forEach((n) => n.removeAttribute('data-obt-original'));
			parsed = new Readability(doc, { charThreshold: 300 }).parse();
		} catch {
			parsed = null;
		}

		let blocks = [];
		if (parsed && parsed.content) {
			try {
				blocks = harvestBlocks(parsed.content, document.location.href);
			} catch {
				blocks = [];
			}
		}

		if (blocks.length < 3) {
			// 降级：叶子块收集（在干净克隆文档上收集，避开已翻译标记与译文宿主）
			method = 'fallback';
			try {
				blocks = harvestFallback(doc);
			} catch {
				blocks = [];
			}
		}

		// 索引/列表型页面检测：源文档有大量标题，但 Readability 产出几乎丢弃了全部标题
		// （如 api.jquery.com 的 354 个接口名 h1 全被剥掉，只留描述段落——读起来无法知道
		// 每段说的是哪个接口）。此类页面降级为叶子块收集，标题与描述都能保留。
		const headingBlocks = blocks.filter((b) => b.type === 'h').length;
		let srcHeadings = 0;
		document.querySelectorAll('h1, h2, h3').forEach((el) => {
			if ((el.textContent || '').trim().length >= 2) srcHeadings++;
		});
		// 覆盖率兜底（参考 web-clipper 的产出比思路）：Readability 产出远小于整页
		// 可视文本时（如 cookie 墙/SPA 壳/误删严重的页面），降级为全量收集。
		// 实测正常文章页产出比 0.69–0.93，异常页 <0.15，阈值取 0.2 安全。
		const pageTextLen = ((document.body && document.body.innerText) || '').replace(/\s+/g, '').length;
		const rdTextLen = blocks
			.filter((b) => b.type !== 'img')
			.reduce((sum, b) => sum + blockText(b).replace(/\s+/g, '').length, 0);
		const lowCoverage = pageTextLen > 1000 && rdTextLen / pageTextLen < 0.2;
		let fbError = null;
		if ((srcHeadings >= 6 && headingBlocks <= 2) || lowCoverage) {
			method = 'fallback';
			try {
				// 注意：Readability.parse 会原地掏空传入文档（剥掉全部标题），
				// 必须用全新克隆收集，才能拿回完整标题结构
				blocks = harvestFallback(document.cloneNode(true));
			} catch (err) {
				fbError = String(err.message || err).slice(0, 120);
				// 回退失败：保留 Readability 产物（退化但可用）
			}
		}
		window.__obtDiag = { srcHeadings, headingBlocks, method, fbCount: blocks.length, fbError, extractWorld: 'x' };
		const __diagSnapshot = JSON.stringify(window.__obtDiag);

		if (blocks.length < 1) return { ok: false, reason: 'no-content' };

		const textLength = blocks
			.filter((b) => b.type !== 'img')
			.reduce((sum, b) => sum + blockText(b).length, 0);

		return {
			ok: true,
			__diagSnapshot,
			data: {
				title: (parsed && parsed.title) || document.title || '未命名页面',
				byline: (parsed && parsed.byline) || '',
				siteName: (parsed && parsed.siteName) || document.location.hostname,
				sourceUrl: document.location.href,
				lang: (parsed && parsed.lang) || document.documentElement.lang || '',
				method,
				capturedAt: Date.now(),
				blocks,
				textLength,
			},
		};
	};
	/**
	 * 阅读模式入口：优先 webxtract，失败时保留原 Readability 结果。
	 * 返回 Promise 是有意的：chrome.scripting.executeScript 会等待它。
	 */
	OBT.extractArticle = async function () {
		let baseline;
		try {
			baseline = OBT.extractReadabilityArticle();
		} catch (error) {
			baseline = { ok: false, reason: 'readability-error', error: String(error.message || error) };
		}

		let settings = {};
		try {
			settings = (await OBT.getSettings?.()) || {};
		} catch {
			// 设置不可读时使用默认的 webxtract 原型路径。
		}
		if ((settings.readerExtractor || 'webxtract') === 'readability') return baseline;

		const adapter = self.OBTWebXtractReader;
		if (!adapter || typeof OBT.rpcCall !== 'function') return baseline;
		try {
			const html = adapter.serialize(document);
			const bytes = new TextEncoder().encode(html).length;
			if (bytes > 10 * 1024 * 1024) throw new Error(`HTML 超过 webxtract 10MB 限制 (${bytes} 字节)`);
			const result = await OBT.rpcCall('reader:webxtract', {
				html,
				url: document.location.href,
			});
			const data = adapter.toReaderData(result, baseline?.ok ? baseline.data : null, document);
			if (!data) return baseline;
			return {
				ok: true,
				data,
				__diagSnapshot: JSON.stringify({
					extractor: 'webxtract',
					sourceMethod: baseline?.data?.method || '',
					webxtractConfidence: result.bodyConfidence ?? null,
				}),
			};
		} catch (error) {
			// 网络、权重、HTML 结构或映射失败都不应让 阅读模式不可用。
			window.__obtWebXtractError = String(error.message || error).slice(0, 300);
			return baseline;
		}
	};

	// 诊断/测试入口：降级收集（含导航容器与纯链接列表降噪）
	OBT.harvestFallback = harvestFallback;
})();
