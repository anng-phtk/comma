import { mergeAttributes, Node } from '@tiptap/core';
import jsuites from 'jsuites';
import jspreadsheet from 'jspreadsheet-ce';
import 'jsuites/dist/jsuites.css';
import 'jspreadsheet-ce/dist/jspreadsheet.css';

import type {
	SpreadsheetColumnMeta,
	SpreadsheetWidgetData,
} from '../contracts/metadata-contracts';
import { eventBus } from '../core/eventBus';
import {
	exportSpreadsheetAsCsv,
	exportSpreadsheetAsJson,
} from '../services/spreadsheet-io';

(window as unknown as { jsuites?: unknown }).jsuites = jsuites;

export interface SpreadsheetInitInput {
	title?: string;
	columns?: SpreadsheetColumnMeta[];
	data?: Array<Array<string | number | boolean>>;
}

declare module '@tiptap/core' {
	interface Commands<ReturnType> {
		spreadsheetBlock: {
			insertSpreadsheetBlock: (input?: SpreadsheetInitInput) => ReturnType;
		};
	}
}

function colIndexToLetter(index: number): string {
	let n = index;
	let result = '';
	while (n >= 0) {
		result = String.fromCharCode((n % 26) + 65) + result;
		n = Math.floor(n / 26) - 1;
	}
	return result || 'A';
}

function makeWidgetId(): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return `sheet-${crypto.randomUUID().slice(0, 8)}`;
	}
	return `sheet-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function createDefaultPayload(): {
	columns: SpreadsheetColumnMeta[];
	data: Array<Array<string | number | boolean>>;
} {
	return {
		columns: [
			{ title: '', width: 120 },
			{ title: '', width: 120 },
			{ title: '', width: 120 },
			{ title: '', width: 120 },
		],
		data: [
			['', '', '', ''],
			['', '', '', ''],
			['', '', '', ''],
			['', '', '', ''],
		],
	};
}

function parseSheetData(raw: unknown): {
	columns: SpreadsheetColumnMeta[];
	data: Array<Array<string | number | boolean>>;
} {
	if (typeof raw === 'string' && raw.trim()) {
		try {
			const parsed = JSON.parse(raw) as {
				columns?: SpreadsheetColumnMeta[];
				data?: Array<Array<string | number | boolean>>;
			};
			if (Array.isArray(parsed.data) && Array.isArray(parsed.columns)) {
				return {
					columns: parsed.columns,
					data: parsed.data,
				};
			}
		} catch {
			// fall back to default
		}
	}
	return createDefaultPayload();
}

export const SpreadsheetNode = Node.create({
	name: 'spreadsheetBlock',
	group: 'block',
	atom: true,
	isolating: true,
	draggable: false,

	addAttributes() {
		return {
			widgetId: {
				default: null,
				parseHTML: (el) => el.getAttribute('data-widget-id'),
				renderHTML: (attrs) => ({
					'data-widget-id': attrs.widgetId || makeWidgetId(),
				}),
			},
			title: {
				default: 'Spreadsheet',
				parseHTML: (el) => el.getAttribute('data-widget-title') || 'Spreadsheet',
				renderHTML: (attrs) => ({
					'data-widget-title': attrs.title || 'Spreadsheet',
				}),
			},
			sheetData: {
				default: JSON.stringify(createDefaultPayload()),
				parseHTML: (el) =>
					el.getAttribute('data-widget-data') ||
					JSON.stringify(createDefaultPayload()),
				renderHTML: (attrs) => ({
					'data-widget-data':
						attrs.sheetData || JSON.stringify(createDefaultPayload()),
				}),
			},
		};
	},

	parseHTML() {
		return [
			{
				tag: 'div[data-comma-widget="spreadsheet"]',
			},
		];
	},

	renderHTML({ HTMLAttributes }) {
		return [
			'div',
			mergeAttributes(HTMLAttributes, {
				'data-comma-widget': 'spreadsheet',
				class: 'comma-widget-block comma-spreadsheet-block',
			}),
		];
	},

	addCommands() {
		return {
			insertSpreadsheetBlock:
				(input?: SpreadsheetInitInput) =>
				({ chain }) => {
					const payload = input?.data
						? {
								columns: input.columns ?? [],
								data: input.data,
							}
						: createDefaultPayload();

					return chain()
						.insertContent([
							{
								type: this.name,
								attrs: {
									widgetId: makeWidgetId(),
									title: input?.title || 'Spreadsheet',
									sheetData: JSON.stringify(payload),
								},
							},
							{
								type: 'paragraph',
							},
						])
						.focus()
						.run();
				},
		};
	},

	addNodeView() {
		return ({ node, editor, getPos }) => {
			let currentNode = node;
			let syncTimer: number | undefined;
			let worksheet: jspreadsheet.WorksheetInstance | null = null;

			const dom = document.createElement('div');
			dom.className = 'comma-widget-block comma-spreadsheet-block';
			dom.setAttribute('data-comma-widget', 'spreadsheet');
			dom.setAttribute('contenteditable', 'false');

			const header = document.createElement('div');
			header.className = 'comma-widget-header';

			const badge = document.createElement('span');
			badge.className = 'comma-widget-badge';
			badge.textContent = '⊞ SHEET';

			const titleInput = document.createElement('input');
			titleInput.type = 'text';
			titleInput.className = 'comma-widget-title-input';
			titleInput.value = String(currentNode.attrs.title || 'Spreadsheet');

			const controls = document.createElement('div');
			controls.className = 'comma-widget-controls';

			const addRowBtn = document.createElement('button');
			addRowBtn.type = 'button';
			addRowBtn.textContent = '+ Row';

			const addColBtn = document.createElement('button');
			addColBtn.type = 'button';
			addColBtn.textContent = '+ Col';

			const exportCsvBtn = document.createElement('button');
			exportCsvBtn.type = 'button';
			exportCsvBtn.textContent = 'CSV';
			exportCsvBtn.title = 'Export this sheet to CSV';

			const exportJsonBtn = document.createElement('button');
			exportJsonBtn.type = 'button';
			exportJsonBtn.textContent = 'JSON';
			exportJsonBtn.title = 'Export this sheet to JSON';

			const deleteBtn = document.createElement('button');
			deleteBtn.type = 'button';
			deleteBtn.className = 'danger';
			deleteBtn.textContent = '×';
			deleteBtn.title = 'Remove spreadsheet block';

			controls.append(addRowBtn, addColBtn, exportCsvBtn, exportJsonBtn, deleteBtn);
			header.append(badge, titleInput, controls);

			const formulaBar = document.createElement('div');
			formulaBar.className = 'comma-formula-bar';

			const cellRefEl = document.createElement('span');
			cellRefEl.className = 'comma-formula-ref';
			cellRefEl.textContent = 'A1';
			cellRefEl.title = 'Selected cell reference';

			const cancelFormulaBtn = document.createElement('button');
			cancelFormulaBtn.type = 'button';
			cancelFormulaBtn.className = 'comma-formula-btn';
			cancelFormulaBtn.textContent = '✕';
			cancelFormulaBtn.title = 'Cancel edit (Esc)';

			const applyFormulaBtn = document.createElement('button');
			applyFormulaBtn.type = 'button';
			applyFormulaBtn.className = 'comma-formula-btn';
			applyFormulaBtn.textContent = '✓';
			applyFormulaBtn.title = 'Apply formula (Enter)';

			const fxLabel = document.createElement('span');
			fxLabel.className = 'comma-formula-fx';
			fxLabel.textContent = 'fx';

			const formulaInput = document.createElement('input');
			formulaInput.type = 'text';
			formulaInput.className = 'comma-formula-input';
			formulaInput.placeholder =
				'Value or formula (e.g. =SUM(A1:A3), =A1+A2)';
			formulaInput.spellcheck = false;
			formulaInput.autocomplete = 'off';

			formulaBar.append(
				cellRefEl,
				cancelFormulaBtn,
				applyFormulaBtn,
				fxLabel,
				formulaInput
			);

			const gridHost = document.createElement('div');
			gridHost.className = 'comma-spreadsheet-host';

			dom.append(header, formulaBar, gridHost);

			const buildSnapshot = (): SpreadsheetWidgetData => {
				const fallback = parseSheetData(currentNode.attrs.sheetData);
				if (!worksheet) {
					return {
						id: String(currentNode.attrs.widgetId || ''),
						title: titleInput.value.trim() || 'Spreadsheet',
						columns: fallback.columns,
						data: fallback.data,
					};
				}

				const rawRows = worksheet.getData(false, true);
				const headerResult = worksheet.getHeaders(true);
				const headerTitles = Array.isArray(headerResult)
					? headerResult
					: String(headerResult).split(',');

				const colCount = Math.max(
					headerTitles.length,
					rawRows.reduce((m, r) => Math.max(m, r.length), 0)
				);
				const columns: SpreadsheetColumnMeta[] = Array.from(
					{ length: colCount },
					(_, i) => {
						const rawTitle = (headerTitles[i] ?? '').trim();
						const isDefaultLetter = !rawTitle || rawTitle === colIndexToLetter(i);
						return {
							title: isDefaultLetter ? '' : rawTitle,
							width: fallback.columns[i]?.width || 120,
						};
					}
				);

				return {
					id: String(currentNode.attrs.widgetId || ''),
					title: titleInput.value.trim() || 'Spreadsheet',
					columns,
					data: rawRows,
				};
			};

			const commitAttributes = () => {
				const pos = typeof getPos === 'function' ? getPos() : undefined;
				if (typeof pos !== 'number') return;

				const snap = buildSnapshot();
				const serialized = JSON.stringify({
					columns: snap.columns,
					data: snap.data,
				});

				if (
					serialized === currentNode.attrs.sheetData &&
					snap.title === currentNode.attrs.title
				) {
					return;
				}

				const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
					...currentNode.attrs,
					title: snap.title,
					sheetData: serialized,
				});
				editor.view.dispatch(tr);
			};

			const scheduleCommit = () => {
				if (syncTimer !== undefined) {
					window.clearTimeout(syncTimer);
				}
				syncTimer = window.setTimeout(() => {
					syncTimer = undefined;
					commitAttributes();
				}, 100);
			};

			let activeX = 0;
			let activeY = 0;
			let dirtyFormula = false;

			const loadCellToFormulaBar = (x: number, y: number) => {
				const raw = worksheet?.getValueFromCoords(x, y, false);
				formulaInput.value =
					raw === null || raw === undefined ? '' : String(raw);
				dirtyFormula = false;
			};

			const applyFormula = () => {
				if (!worksheet) return;
				worksheet.setValueFromCoords(activeX, activeY, formulaInput.value, false);
				dirtyFormula = false;
				scheduleCommit();
			};

			const revertFormula = () => {
				dirtyFormula = false;
				loadCellToFormulaBar(activeX, activeY);
			};

			const initial = parseSheetData(currentNode.attrs.sheetData);
			const instances = jspreadsheet(gridHost, {
				parseFormulas: true,
				about: false,
				worksheets: [
					{
						data: initial.data,
						defaultColWidth: 120,
						columns: initial.columns.map((c, idx) => {
							const customTitle =
								c.title && c.title !== colIndexToLetter(idx)
									? c.title
									: undefined;
							return customTitle
								? { title: customTitle, width: c.width ?? 120 }
								: { width: c.width ?? 120 };
						}),
						minDimensions: [
							Math.max(4, initial.columns.length),
							Math.max(3, initial.data.length),
						],
					},
				],
				onselection: (_instance, x1, y1, x2, y2) => {
					if (dirtyFormula) {
						applyFormula();
					}
					activeX = x1;
					activeY = y1;
					const startRef = `${colIndexToLetter(x1)}${y1 + 1}`;
					const endRef = `${colIndexToLetter(x2)}${y2 + 1}`;
					cellRefEl.textContent =
						x1 === x2 && y1 === y2 ? startRef : `${startRef}:${endRef}`;
					loadCellToFormulaBar(x1, y1);
				},
				onchange: (_instance, _cell, colIndex, rowIndex) => {
					scheduleCommit();
					if (
						Number(colIndex) === activeX &&
						Number(rowIndex) === activeY &&
						document.activeElement !== formulaInput
					) {
						loadCellToFormulaBar(activeX, activeY);
					}
				},
				onchangeheader: () => scheduleCommit(),
				oninsertrow: () => scheduleCommit(),
				ondeleterow: () => scheduleCommit(),
				oninsertcolumn: () => scheduleCommit(),
				ondeletecolumn: () => scheduleCommit(),
			});
			worksheet = instances[0] ?? null;
			loadCellToFormulaBar(0, 0);

			// Isolate the formula bar from Jspreadsheet's document-level mouse/key listeners.
			for (const evtName of [
				'mousedown',
				'keydown',
				'keyup',
				'keypress',
				'copy',
				'cut',
				'paste',
			] as const) {
				formulaBar.addEventListener(evtName, (e) => {
					e.stopPropagation();
				});
			}

			formulaInput.addEventListener('input', () => {
				dirtyFormula = true;
			});

			formulaInput.addEventListener('keydown', (e) => {
				if (e.key === 'Enter') {
					e.preventDefault();
					applyFormula();
					formulaInput.blur();
				} else if (e.key === 'Escape') {
					e.preventDefault();
					revertFormula();
					formulaInput.blur();
				}
			});

			formulaInput.addEventListener('blur', () => {
				if (dirtyFormula) {
					applyFormula();
				}
			});

			applyFormulaBtn.addEventListener('mousedown', (e) => {
				e.preventDefault();
				e.stopPropagation();
				applyFormula();
				formulaInput.blur();
			});

			cancelFormulaBtn.addEventListener('mousedown', (e) => {
				e.preventDefault();
				e.stopPropagation();
				revertFormula();
				formulaInput.blur();
			});

			titleInput.addEventListener('change', () => commitAttributes());

			addRowBtn.addEventListener('click', () => {
				worksheet?.insertRow();
				scheduleCommit();
			});

			addColBtn.addEventListener('click', () => {
				worksheet?.insertColumn();
				scheduleCommit();
			});

			exportCsvBtn.addEventListener('click', () => {
				void (async () => {
					const name = await exportSpreadsheetAsCsv(buildSnapshot());
					if (name) {
						eventBus.emit('toast:show', {
							message: `Exported ${name}`,
							type: 'success',
						});
					}
				})();
			});

			exportJsonBtn.addEventListener('click', () => {
				void (async () => {
					const name = await exportSpreadsheetAsJson(buildSnapshot());
					if (name) {
						eventBus.emit('toast:show', {
							message: `Exported ${name}`,
							type: 'success',
						});
					}
				})();
			});

			deleteBtn.addEventListener('click', () => {
				const pos = typeof getPos === 'function' ? getPos() : undefined;
				if (typeof pos !== 'number') return;
				const tr = editor.state.tr.delete(pos, pos + currentNode.nodeSize);
				editor.view.dispatch(tr);
			});

			return {
				dom,
				stopEvent: () => true,
				ignoreMutation: () => true,
				update(updatedNode) {
					if (updatedNode.type !== currentNode.type) return false;
					if (updatedNode.attrs.widgetId !== currentNode.attrs.widgetId) {
						return false;
					}
					currentNode = updatedNode;
					if (
						document.activeElement !== titleInput &&
						titleInput.value !== String(updatedNode.attrs.title || 'Spreadsheet')
					) {
						titleInput.value = String(updatedNode.attrs.title || 'Spreadsheet');
					}
					return true;
				},
				destroy() {
					if (syncTimer !== undefined) {
						window.clearTimeout(syncTimer);
					}
					try {
						jspreadsheet.destroy(
							gridHost as unknown as jspreadsheet.JspreadsheetInstanceElement
						);
					} catch {
						// ignore cleanup errors if already detached
					}
					worksheet = null;
				},
			};
		};
	},
});
