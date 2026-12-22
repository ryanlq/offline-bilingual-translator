/**
 * webxtract 阅读模式适配器（经典脚本，可在 content script 与本地 preview 复用）
 *
 * webxtract 负责选择正文块；这里把选中块映射回原 DOM/Readability Blocks，
 * 尽量保留原 HTML、图片和代码块。无法映射时使用安全的纯文本块，并由调用方
 * 决定是否回退到 Readability。
 */
(function () {
	'use strict';

	const NS = (self.OBTWebXtractReader = self.OBTWebXtractReader || {});
	const INLINE_KEEP = new Set([
		'a', 'b', 'strong', 'i', 'em', 'u', 'span', 'small', 'sub', 'sup', 'abbr', 'code', 'br',
		'del', 's', 'strike',
	]);
	const BLOCK_DESC_SELECTOR = [
		'div', 'main', 'section', 'article', 'aside', 'nav', 'header', 'footer',
		'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
		'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'blockquote', 'pre',
		'figure', 'figcaption', 'form', 'fieldset', 'details', 'summary', 'address', 'hgroup',
	].join(',');

	function escapeHtml(text) {
		return String(text ?? '')
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;');
	}

	function escapeAttribute(value) {
		return escapeHtml(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
	}

	/** 只保留http(s)、mailto和安全相对链接；同时尽量解析成原页面绝对 URL。 */
	function safeUrl(el, raw) {
		const value = String(raw || '').trim();
		if (!value) return '';
		try {
			const base = el.ownerDocument?.location?.href;
			const absolute = base && /^https?:/i.test(base) ? new URL(value, base).href : value;
			if (/^https?:\/\//i.test(absolute) || /^mailto:/i.test(absolute)) return absolute;
			if (!/^[a-z][a-z0-9+.-]*:/i.test(absolute) && !absolute.startsWith('//')) return absolute;
		} catch {
			// 无效 URL 直接丢弃，避免javascript:/data:等危险协议进入阅读器。
		}
		return '';
	}

	function linkAttribute(el) {
		const href = safeUrl(el, el.getAttribute('href'));
		return href ? ` href="${escapeAttribute(href)}"` : '';
	}

	function textFromHtml(value) {
		if (!value) return '';
		try {
			return new DOMParser().parseFromString(String(value), 'text/html').body.textContent || '';
		} catch {
			return String(value).replace(/<[^>]*>/g, ' ');
		}
	}

	/** 忽略空白、标点和符号，用于把 webxtract 文本与原 DOM 文本对齐。 */
	function normalize(value) {
		return textFromHtml(value)
			.replace(/[\s\p{P}\p{S}]+/gu, '')
			.toLowerCase();
	}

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

	function htmlFromElement(el) {
		return cleanFragment(el);
	}

	function blockFromElement(el) {
		const tag = el.tagName.toLowerCase();
		if (/^h[1-6]$/.test(tag)) {
			return { type: 'h', html: htmlFromElement(el), level: Number(tag[1]) };
		}
		if (tag === 'blockquote') {
			return { type: 'quote', html: htmlFromElement(el), level: 0 };
		}
		if (['ul', 'ol', 'dl'].includes(tag)) {
			return listBlockFromElement(el);
		}
		if (tag === 'li' || tag === 'dt' || tag === 'dd') {
			const listType = tag === 'li' ? (el.closest('ol') ? 'ol' : 'ul') : 'dl';
			return {
				type: 'list',
				listType,
				items: [{ tag, html: htmlFromElement(el) }],
			};
		}
		if (tag === 'pre' || tag === 'code') {
			const raw = String(el.innerText || el.textContent || '').slice(0, 20000);
			return {
				type: 'pre',
				html: escapeHtml(raw),
				code: tag === 'code' || Boolean(el.querySelector('code')),
				level: 0,
			};
		}
		return { type: 'p', html: htmlFromElement(el), level: 0 };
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
			.filter((item) => normalize(item.html).length > 0);
		if (!items.length) return null;
		return {
			type: 'list',
			listType: isDefinitionList ? 'dl' : tag === 'ol' ? 'ol' : 'ul',
			items,
		};
	}

	function tableBlockFromElement(tableEl) {
		const sourceRows = Array.from(tableEl.rows || []).filter((row) => row.cells?.length);
		const rows = sourceRows
			.map((row) => Array.from(row.cells || []).map((cell) => ({
				html: cleanFragment(cell),
				header: cell.tagName === 'TH',
				colSpan: cell.colSpan || 1,
				rowSpan: cell.rowSpan || 1,
				scope: cell.getAttribute('scope') || '',
			})))
			.filter((cells) => cells.length > 0);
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

	function words(value) {
		return new Set(
			(textFromHtml(value).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []),
		);
	}

	/** 找与 trace 表格对应的原 table；不依赖 article/main 容器，避免普通 div 页面丢表。 */
	function findTableElement(rootDocument, webBlock, usedTables) {
		const candidates = Array.from(rootDocument.querySelectorAll('table'))
			.filter((table) => !usedTables.has(table) && !table.closest('nav, aside, footer, [role="navigation"]'));
		if (!candidates.length) return null;
		const webWords = words(webBlock.text);
		const webNorm = normalize(webBlock.text);
		let best = null;
		let bestScore = -1;
		for (const table of candidates) {
			const tableWords = words(table.textContent);
			let shared = 0;
			for (const word of webWords) if (tableWords.has(word)) shared++;
			const score = shared / Math.max(1, Math.min(webWords.size || 1, tableWords.size || 1));
			const tableNorm = normalize(table.textContent);
			const contained = webNorm && tableNorm &&
				(tableNorm.includes(webNorm) || webNorm.includes(tableNorm));
			const finalScore = contained ? 1 : score;
			if (finalScore > bestScore) {
				bestScore = finalScore;
				best = table;
			}
		}
		return bestScore > 0 || candidates.length === 1 ? best : null;
	}

	/** 序列化一个干净的文档副本；保留 JSON-LD，供 webxtract 读取元数据。 */
	function imageBlockFromElement(img, baseUrl) {
		let src = safeUrl(img, img.getAttribute('src') || img.getAttribute('data-src'));
		if (!src || /^mailto:/i.test(src)) return null;
		// 解析后的 fixture 文档没有 HTTP location；此时用来源页 URL 补全相对图片地址。
		if (baseUrl && !/^[a-z][a-z0-9+.-]*:/i.test(src) && !src.startsWith('//')) {
			try {
				src = new URL(src, baseUrl).href;
			} catch {
				// 保留原相对地址，阅读器会按当前基址安全解析。
			}
		}
		return {
			type: 'img',
			src,
			alt: (img.getAttribute('alt') || '').trim(),
		};
	}

	/** 从文章区域恢复 DOM 图片；void 标签不进入 Bergamot HTML，因此统一成独立图片块。 */
	function insertDomImages(entries, rootDocument, baseUrl) {
		if (!rootDocument?.querySelectorAll) return entries;
		const images = [...new Set(rootDocument.querySelectorAll('article img, main img, [role="main"] img'))];
		for (const img of images) {
			if (img.closest('nav, aside, footer, [role="navigation"]')) continue;
			const block = imageBlockFromElement(img, baseUrl);
			if (!block) continue;
			const containingIndex = entries.findIndex((entry) =>
				entry.domElement && entry.domElement !== img && entry.domElement.contains(img));
			if (containingIndex >= 0) {
				entries.splice(containingIndex + 1, 0, { block, domElement: img });
				continue;
			}
			let insertAt = entries.findIndex((entry) => {
				const el = entry.domElement;
				return el && Boolean(img.compareDocumentPosition(el) & 4); // el follows img
			});
			if (insertAt < 0) {
				let previous = -1;
				entries.forEach((entry, index) => {
					const el = entry.domElement;
					if (el && (img.compareDocumentPosition(el) & 2)) previous = index; // el precedes img
				});
				insertAt = previous + 1;
			}
			entries.splice(insertAt, 0, { block, domElement: img });
		}
		return entries;
	}

	NS.serialize = function (rootDocument) {
		const clone = rootDocument.documentElement.cloneNode(true);
		clone.querySelectorAll('[data-obt-host]').forEach((node) => node.remove());
		clone.querySelectorAll('[data-obt-original], [data-obt-highlight]').forEach((node) => {
			node.removeAttribute('data-obt-original');
			node.removeAttribute('data-obt-highlight');
		});
		clone.querySelectorAll('script:not([type="application/ld+json"])').forEach((node) => node.remove());
		clone.querySelectorAll('style, noscript').forEach((node) => node.remove());
		return `<!doctype html>\n${clone.outerHTML}`;
	};

	function candidateElements(rootDocument) {
		const selector = [
			'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li', 'ul', 'ol', 'dl', 'blockquote', 'figcaption',
			'dt', 'dd', 'pre', 'td', 'th', 'div',
		].join(',');
		const seen = new Set();
		const out = [];
		for (const el of rootDocument.querySelectorAll(selector)) {
			if (seen.has(el) || el.closest('[data-obt-host]')) continue;
			seen.add(el);
			// 列表容器也要参与匹配；其他容器只保留叶子块，避免父容器和子段落同时匹配。
			const isListContainer = ['UL', 'OL', 'DL'].includes(el.tagName);
			if (!isListContainer && el.querySelector(BLOCK_DESC_SELECTOR)) continue;
			const text = String(el.textContent || '').trim();
			const norm = normalize(text);
			if (norm.length < 2) continue;
			const block = blockFromElement(el);
			if (!block) continue;
			out.push({ element: el, text, norm, block });
		}
		// 短文本优先，避免把父容器误匹配为子段落。
		out.sort((a, b) => a.norm.length - b.norm.length);
		return out;
	}

	function baselineCandidates(baseline) {
		return (baseline?.blocks || [])
			.map((block, index) => ({
				block,
				index,
				norm: normalize(blockText(block)),
			}))
			.filter((item) => item.block.type !== 'img' && item.norm.length >= 2);
	}

	function findMatch(norm, baselineItems, domItems, usedBaseline, usedDom) {
		if (!norm) return null;
		const exactBaseline = baselineItems.find((item) => !usedBaseline.has(item.index) && item.norm === norm);
		if (exactBaseline) return { kind: 'baseline', item: exactBaseline };
		const exactDom = domItems.find((item) => !usedDom.has(item.element) && item.norm === norm);
		if (exactDom) return { kind: 'dom', item: exactDom };

		// webxtract 可能会合并/拆分空白或表格文本。只在文本足够长时做容错匹配，
		// 短导航项不参与模糊匹配，避免误删或错位。
		if (norm.length >= 16) {
			let best = null;
			let bestScore = 0;
			for (const item of baselineItems) {
				if (usedBaseline.has(item.index) || item.norm.length < 12) continue;
				const contains = item.norm.includes(norm) || norm.includes(item.norm);
				if (!contains) continue;
				const score = Math.min(item.norm.length, norm.length) / Math.max(item.norm.length, norm.length);
				if (score > bestScore) {
					bestScore = score;
					best = { kind: 'baseline', item };
				}
			}
			for (const item of domItems) {
				if (usedDom.has(item.element) || item.norm.length < 12) continue;
				const contains = item.norm.includes(norm) || norm.includes(item.norm);
				if (!contains) continue;
				const score = Math.min(item.norm.length, norm.length) / Math.max(item.norm.length, norm.length);
				if (score > bestScore) {
					bestScore = score;
					best = { kind: 'dom', item };
				}
			}
			if (bestScore >= 0.72) return best;
		}
		return null;
	}

	function plainBlock(text, tag) {
		const normalizedTag = String(tag || '').toLowerCase();
		if (/^h[1-6]$/.test(normalizedTag)) {
			return { type: 'h', html: escapeHtml(text), level: Number(normalizedTag[1]) };
		}
		if (normalizedTag === 'blockquote') {
			return { type: 'quote', html: escapeHtml(text).replace(/\n+/g, ' '), level: 0 };
		}
		if (['ul', 'ol', 'dl'].includes(normalizedTag)) {
			const lines = text.split(/\n+/).map((line) => line.trim()).filter(Boolean);
			const items = (lines.length ? lines : [text]).map((line, index) => ({
				tag: normalizedTag === 'dl' ? (index % 2 === 0 ? 'dt' : 'dd') : 'li',
				html: escapeHtml(line),
			}));
			return { type: 'list', listType: normalizedTag, items };
		}
		if (['li', 'dt', 'dd'].includes(normalizedTag)) {
			return {
				type: 'list',
				listType: normalizedTag === 'li' ? 'ul' : 'dl',
				items: [{ tag: normalizedTag, html: escapeHtml(text).replace(/\n+/g, ' ') }],
			};
		}
		if (normalizedTag === 'table') {
			// webxtract 的表格 trace 使用 “- cell” 行表示；保留为只读文本块，
			// 不让短表格因为置信度略低而从文章中消失。
			const formatted = text
				.split('\n')
				.map((line) => line.replace(/^\s*-\s*/, '').trim())
				.filter(Boolean)
				.join(' | ');
			return { type: 'pre', html: escapeHtml(formatted), level: 0 };
		}
		if (normalizedTag === 'pre' || normalizedTag === 'code') {
			return { type: 'pre', html: escapeHtml(text), code: true, level: 0 };
		}
		return { type: 'p', html: escapeHtml(text).replace(/\n+/g, ' '), level: 0 };
	}

	function webBlocks(result, rootDocument) {
		const traceBlocks = result?.trace?.blocks;
		if (Array.isArray(traceBlocks)) {
			return traceBlocks
				.filter((block) => {
					const fields = block.fields || ['body'];
					const isContentTable = block.tag === 'table' && Number(block.bodyScore || 0) >= 0.2;
					if (!fields.includes('body') && !isContentTable) return false;
					//标题、作者、日期有独立字段，不再重复放进正文。
					return !['title', 'author', 'date'].some((field) => fields.includes(field));
				})
				.map((block) => ({ text: block.text || '', tag: block.tag || 'p' }));
		}
		return String(result?.bodyText || '')
			.split(/\n{2,}/)
			.map((text) => text.trim())
			.filter(Boolean)
			.map((text) => ({ text, tag: 'p' }));
	}

	function splitText(text, tag) {
		const value = String(text || '').trim();
		if (!value) return [];
		if (['pre', 'code', 'table', 'ul', 'ol', 'dl'].includes(String(tag || '').toLowerCase())) return [value];
		return value.split(/\n+/).map((part) => part.trim()).filter(Boolean);
	}

	function blockText(block) {
		if (block.type === 'list') {
			return (block.items || []).map((item) => textFromHtml(item.html)).join(' ');
		}
		if (block.type === 'table') {
			return [
				textFromHtml(block.caption || ''),
				...(block.rows || []).flat().map((cell) => textFromHtml(cell.html)),
			].filter(Boolean).join(' ');
		}
		return textFromHtml(block.html || block.text || '');
	}

	function textLength(blocks) {
		return blocks
			.filter((block) => block.type !== 'img')
			.reduce((sum, block) => sum + blockText(block).length, 0);
	}

	/**
	 * 将 webxtract 结果转换为现有 reader 数据包。
	 * baseline 可为 null（本地 preview）；返回 null 表示应回退原提取器。
	 */
	NS.toReaderData = function (result, baseline, rootDocument) {
		if (!result?.isArticle) return null;
		const baselineBlocks = baseline?.blocks || [];
		const baselineItems = baselineCandidates(baseline);
		const domItems = candidateElements(rootDocument);
		const usedBaseline = new Set();
		const usedDom = new Set();
		const entries = [];
		const usedLists = new Set();
		const usedTables = new Set();
		let matchedBaseline = 0;

		for (const webBlock of webBlocks(result, rootDocument)) {
			// table trace 只提供文本摘要；先恢复原 table，避免把单元格当普通段落。
			if (webBlock.tag === 'table') {
				const tableEl = findTableElement(rootDocument, webBlock, usedTables);
				if (tableEl) {
					const tableBlock = tableBlockFromElement(tableEl);
					if (tableBlock) {
						usedTables.add(tableEl);
						for (const item of domItems) {
							if (tableEl.contains(item.element)) usedDom.add(item.element);
						}
						tableEl.querySelectorAll('td, th').forEach((cell) => usedDom.add(cell));
						const tableNorm = normalize(blockText(tableBlock));
						for (const item of baselineItems) {
							if (item.norm && tableNorm.includes(item.norm)) usedBaseline.add(item.index);
						}
						entries.push({ block: tableBlock, domElement: tableEl });
						continue;
					}
				}
			}

			// webxtract 可能把 li 内的 p/div 单独作为 trace；只要能对应到列表祖先，
			// 就重建完整 ul/ol/dl，并消费列表内的所有候选块，避免重复或错位。
			const norm = normalize(webBlock.text);
			const isListTrace = ['li', 'dt', 'dd', 'ul', 'ol', 'dl'].includes(webBlock.tag);
			const exactDom = domItems.find((item) => item.norm === norm);
			const listMatch = exactDom
				? { kind: 'dom', item: exactDom }
				: isListTrace
					? findMatch(norm, [], domItems, usedBaseline, new Set())
					: null;
			const listEl = listMatch?.kind === 'dom'
				? listMatch.item.element.closest('ul, ol, dl')
				: null;
			if (listEl && !listEl.closest('table')) {
				if (usedLists.has(listEl)) continue;
				const listBlock = listBlockFromElement(listEl);
				if (listBlock) {
					usedLists.add(listEl);
					for (const item of domItems) {
						if (listEl.contains(item.element)) usedDom.add(item.element);
					}
					listEl.querySelectorAll('li, dt, dd').forEach((item) => usedDom.add(item));
					const listNorm = normalize(blockText(listBlock));
					for (const item of baselineItems) {
						if (item.norm && listNorm.includes(item.norm)) usedBaseline.add(item.index);
					}
					entries.push({ block: listBlock, domElement: listEl });
					continue;
				}
			}

			for (const part of splitText(webBlock.text, webBlock.tag)) {
				const norm = normalize(part);
				if (!norm) continue;
				const match = webBlock.tag === 'table'
					? null
					: findMatch(norm, baselineItems, domItems, usedBaseline, usedDom);
				if (match?.kind === 'baseline') {
					usedBaseline.add(match.item.index);
					entries.push({ block: match.item.block, baselineIndex: match.item.index });
					matchedBaseline++;
				} else if (match?.kind === 'dom') {
					usedDom.add(match.item.element);
					entries.push({ block: match.item.block, domElement: match.item.element });
				} else {
					entries.push({ block: plainBlock(part, webBlock.tag) });
				}
			}
		}
		if (!entries.length) return null;

		const sourceUrl = baseline?.sourceUrl ||
			(/^https?:/i.test(rootDocument.location?.href || '') ? rootDocument.location.href : result.url) || '';
		insertDomImages(entries, rootDocument, sourceUrl);
		// 在原 baseline 顺序附近插入相邻图片，同时保持结构化 list/table 的顺序。
		if (baselineBlocks.length && matchedBaseline >= 2) {
			const selected = new Set(
				entries.map((entry) => entry.baselineIndex).filter(Number.isInteger),
			);
			const hasSelectedNeighbor = (index) => {
				for (let d = 1; d <= 2; d++) {
					if (selected.has(index - d) || selected.has(index + d)) return true;
				}
				return false;
			};
			baselineBlocks.forEach((block, index) => {
				if (block.type !== 'img' || !hasSelectedNeighbor(index)) return;
				let insertAt = entries.findIndex((entry) =>
					Number.isInteger(entry.baselineIndex) && entry.baselineIndex > index);
				if (insertAt < 0) {
					let previous = -1;
					entries.forEach((entry, entryIndex) => {
						if (Number.isInteger(entry.baselineIndex) && entry.baselineIndex < index) {
							previous = entryIndex;
						}
					});
					insertAt = previous >= 0 ? previous + 1 : 0;
				}
				entries.splice(insertAt, 0, { block });
			});
		}
		const seenImages = new Set();
		const blocks = entries.map((entry) => entry.block).filter((block) => {
			if (block.type !== 'img') return true;
			if (seenImages.has(block.src)) return false;
			seenImages.add(block.src);
			return true;
		});

		const title = result.title || baseline?.title || rootDocument.title || '未命名页面';
		const byline = result.authors?.length
			? result.authors.join(' · ')
			: baseline?.byline || '';
		return {
			title,
			byline,
			siteName: baseline?.siteName || rootDocument.location?.hostname || '',
			sourceUrl,
			lang: rootDocument.documentElement?.lang || baseline?.lang || '',
			method: 'webxtract',
			sourceMethod: baseline?.method || '',
			capturedAt: Date.now(),
			blocks,
			textLength: textLength(blocks),
			webxtractConfidence: result.bodyConfidence ?? null,
		};
	};

	NS.normalize = normalize;
	NS.escapeHtml = escapeHtml;
})();
