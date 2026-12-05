import tabularjs from 'tabularjs';
import type {
	SpreadsheetColumnMeta,
	SpreadsheetWidgetData,
} from '../contracts/metadata-contracts';

interface PickerAcceptType {
	description?: string;
	accept: Record<string, string[]>;
}

interface WritableStreamLike {
	write(data: string | Blob): Promise<void>;
	close(): Promise<void>;
}

interface FileHandleLike {
	readonly name: string;
	getFile(): Promise<File>;
	createWritable(): Promise<WritableStreamLike>;
}

interface PickerWindowLike extends Window {
	showOpenFilePicker?: (options?: {
		multiple?: boolean;
		excludeAcceptAllOption?: boolean;
		types?: PickerAcceptType[];
	}) => Promise<FileHandleLike[]>;
	showSaveFilePicker?: (options?: {
		suggestedName?: string;
		excludeAcceptAllOption?: boolean;
		types?: PickerAcceptType[];
	}) => Promise<FileHandleLike>;
}

export interface ImportedSpreadsheet {
	title: string;
	columns: SpreadsheetColumnMeta[];
	data: Array<Array<string | number | boolean>>;
}

function isAbortError(err: unknown): boolean {
	return err instanceof DOMException && err.name === 'AbortError';
}

function defaultColumnTitle(index: number): string {
	let n = index;
	let label = '';
	while (n >= 0) {
		label = String.fromCharCode(65 + (n % 26)) + label;
		n = Math.floor(n / 26) - 1;
	}
	return label;
}

function triggerDownload(fileName: string, content: string, mime: string): void {
	const blob = new Blob([content], { type: mime });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = fileName;
	document.body.appendChild(a);
	a.click();
	a.remove();
	URL.revokeObjectURL(url);
}

async function saveTextFile(
	suggestedName: string,
	content: string,
	description: string,
	accept: Record<string, string[]>,
	mime: string
): Promise<string | null> {
	const win = window as PickerWindowLike;
	if (win.showSaveFilePicker) {
		try {
			const handle = await win.showSaveFilePicker({
				suggestedName,
				excludeAcceptAllOption: false,
				types: [{ description, accept }],
			});
			const writable = await handle.createWritable();
			await writable.write(content);
			await writable.close();
			return handle.name;
		} catch (err) {
			if (isAbortError(err)) return null;
			throw err;
		}
	}

	triggerDownload(suggestedName, content, mime);
	return suggestedName;
}

async function pickSpreadsheetFile(): Promise<File | null> {
	const win = window as PickerWindowLike;
	if (win.showOpenFilePicker) {
		try {
			const [handle] = await win.showOpenFilePicker({
				multiple: false,
				excludeAcceptAllOption: false,
				types: [
					{
						description: 'Spreadsheets (.xlsx, .xls, .csv, .ods)',
						accept: {
							'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': [
								'.xlsx',
							],
							'application/vnd.ms-excel': ['.xls'],
							'text/csv': ['.csv', '.tsv'],
							'application/vnd.oasis.opendocument.spreadsheet': ['.ods'],
						},
					},
				],
			});
			return await handle.getFile();
		} catch (err) {
			if (isAbortError(err)) return null;
			throw err;
		}
	}

	return new Promise<File | null>((resolve) => {
		const input = document.createElement('input');
		input.type = 'file';
		input.accept = '.xlsx,.xls,.csv,.tsv,.ods';
		input.addEventListener('change', () => {
			resolve(input.files?.[0] ?? null);
		});
		input.click();
	});
}

export async function importSpreadsheetFile(): Promise<ImportedSpreadsheet | null> {
	const file = await pickSpreadsheetFile();
	if (!file) return null;

	const parsed = await tabularjs(file);
	const ws = parsed.worksheets?.[0];
	const rawData = Array.isArray(ws?.data) ? ws.data : [];

	const colCount = Math.max(
		ws?.columns?.length ?? 0,
		rawData.reduce((max, row) => Math.max(max, Array.isArray(row) ? row.length : 0), 0),
		4
	);

	const columns: SpreadsheetColumnMeta[] = Array.from(
		{ length: colCount },
		(_, idx) => ({
			title: ws?.columns?.[idx]?.title || '',
			width: ws?.columns?.[idx]?.width || 120,
		})
	);

	const data: Array<Array<string | number | boolean>> = rawData.map((row) =>
		Array.from({ length: colCount }, (_, idx) => {
			const cell = Array.isArray(row) ? row[idx] : '';
			if (
				typeof cell === 'string' ||
				typeof cell === 'number' ||
				typeof cell === 'boolean'
			) {
				return cell;
			}
			return cell == null ? '' : String(cell);
		})
	);

	// Preserve formula strings if tabularjs attached cells metadata
	if (ws?.cells) {
		for (const [cellAddr, cellMeta] of Object.entries(ws.cells)) {
			if (!cellMeta?.formula) continue;
			const match = /^([A-Z]+)(\d+)$/i.exec(cellAddr);
			if (!match) continue;
			const colLetters = match[1].toUpperCase();
			const rowIdx = Number(match[2]) - 1;
			let colIdx = 0;
			for (let i = 0; i < colLetters.length; i++) {
				colIdx = colIdx * 26 + (colLetters.charCodeAt(i) - 64);
			}
			colIdx -= 1;
			if (rowIdx >= 0 && rowIdx < data.length && colIdx >= 0 && colIdx < colCount) {
				data[rowIdx][colIdx] = cellMeta.formula.startsWith('=')
					? cellMeta.formula
					: `=${cellMeta.formula}`;
			}
		}
	}

	const baseTitle = file.name.replace(/\.[^.]+$/, '') || 'Imported Sheet';
	return {
		title: ws?.worksheetName ? `${baseTitle} — ${ws.worksheetName}` : baseTitle,
		columns,
		data: data.length > 0 ? data : [['', '', '', ''], ['', '', '', '']],
	};
}

export async function exportSpreadsheetAsJson(
	sheet: SpreadsheetWidgetData
): Promise<string | null> {
	const colNames = sheet.columns.map(
		(c, idx) => c.title || defaultColumnTitle(idx)
	);
	const records = sheet.data.map((row) => {
		const obj: Record<string, string | number | boolean> = {};
		colNames.forEach((col, idx) => {
			obj[col] = row[idx] ?? '';
		});
		return obj;
	});

	const payload = {
		title: sheet.title,
		columns: sheet.columns,
		rows: sheet.data,
		records,
	};

	const safeName =
		sheet.title.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '') ||
		'spreadsheet';

	return saveTextFile(
		`${safeName}.json`,
		JSON.stringify(payload, null, 2) + '\n',
		'JSON File (.json)',
		{ 'application/json': ['.json'] },
		'application/json;charset=utf-8'
	);
}

function csvEscape(value: string | number | boolean | undefined): string {
	const s = value === undefined || value === null ? '' : String(value);
	if (/[",\r\n]/.test(s)) {
		return `"${s.replace(/"/g, '""')}"`;
	}
	return s;
}

export async function exportSpreadsheetAsCsv(
	sheet: SpreadsheetWidgetData
): Promise<string | null> {
	const lines = sheet.data.map((row) => row.map(csvEscape).join(','));
	const csv = lines.join('\r\n') + '\r\n';
	const safeName =
		sheet.title.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '') ||
		'spreadsheet';

	return saveTextFile(
		`${safeName}.csv`,
		csv,
		'CSV File (.csv)',
		{ 'text/csv': ['.csv'] },
		'text/csv;charset=utf-8'
	);
}
