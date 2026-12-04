import type { AIProviderPresetId, AISettings } from '../contracts/ai-contracts';
import { eventBus } from '../core/eventBus';
import { testAIConnection } from './ai-client';

const STORAGE_KEY = 'comma.ai.settings.v1';

interface ProviderPresetDefaults {
	label: string;
	baseUrl: string;
	model: string;
	mode: 'chat' | 'fim';
	disableThinking: boolean;
	maxContextTokens: number;
	fimPrefix: string;
	fimSuffix: string;
	fimMiddle: string;
}

export const AI_PRESETS: Record<AIProviderPresetId, ProviderPresetDefaults> = {
	cloud: {
		label: 'Cloud / Custom (OpenAI-Compatible)',
		baseUrl: '',
		model: '',
		mode: 'chat',
		disableThinking: false,
		maxContextTokens: 8192,
		fimPrefix: '<|fim_prefix|>',
		fimSuffix: '<|fim_suffix|>',
		fimMiddle: '<|fim_middle|>',
	},
	'llama-cpp': {
		label: 'Local llama.cpp (llama-server)',
		baseUrl: 'http://localhost:8080/v1',
		model: '',
		mode: 'fim',
		disableThinking: true,
		maxContextTokens: 8192,
		fimPrefix: '<|fim_prefix|>',
		fimSuffix: '<|fim_suffix|>',
		fimMiddle: '<|fim_middle|>',
	},
	ollama: {
		label: 'Local Ollama',
		baseUrl: 'http://localhost:11434/v1',
		model: '',
		mode: 'fim',
		disableThinking: true,
		maxContextTokens: 8192,
		fimPrefix: '<|fim_prefix|>',
		fimSuffix: '<|fim_suffix|>',
		fimMiddle: '<|fim_middle|>',
	},
};

function createDefaultSettings(): AISettings {
	const p = AI_PRESETS.cloud;
	return {
		preset: 'cloud',
		baseUrl: p.baseUrl,
		apiKey: '',
		rememberApiKey: false,
		model: p.model,
		mode: p.mode,
		maxContextTokens: p.maxContextTokens,
		disableThinking: p.disableThinking,
		ghostEnabled: false,
		ghostDebounceMs: 450,
		fimPrefix: p.fimPrefix,
		fimSuffix: p.fimSuffix,
		fimMiddle: p.fimMiddle,
	};
}

let inMemorySettings: AISettings | null = null;

function normalizePreset(rawPreset: unknown): AIProviderPresetId {
	if (rawPreset === 'llama-cpp' || rawPreset === 'ollama' || rawPreset === 'cloud') {
		return rawPreset;
	}
	return 'cloud';
}

export function getAISettings(): AISettings {
	if (inMemorySettings) {
		return { ...inMemorySettings };
	}

	const defaults = createDefaultSettings();
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (raw) {
			const parsed = JSON.parse(raw) as Partial<AISettings>;
			inMemorySettings = {
				...defaults,
				...parsed,
				preset: normalizePreset(parsed.preset),
				apiKey: parsed.rememberApiKey && typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
			};
			return { ...inMemorySettings };
		}
	} catch {
		// ignore malformed storage
	}

	inMemorySettings = defaults;
	return { ...inMemorySettings };
}

export function saveAISettings(next: AISettings): AISettings {
	inMemorySettings = { ...next };
	const toPersist: AISettings = {
		...next,
		apiKey: next.rememberApiKey ? next.apiKey : '',
	};
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(toPersist));
	} catch {
		// ignore storage quota errors
	}
	eventBus.emit('ai:settings-changed', { settings: { ...inMemorySettings } });
	return { ...inMemorySettings };
}

export function showAISettingsDialog(): Promise<AISettings | null> {
	const current = getAISettings();

	return new Promise((resolve) => {
		const backdrop = document.createElement('div');
		backdrop.className = 'comma-modal-backdrop';
		backdrop.setAttribute('role', 'dialog');
		backdrop.setAttribute('aria-modal', 'true');

		const dialog = document.createElement('div');
		dialog.className = 'comma-modal-dialog comma-ai-modal panel';

		dialog.innerHTML = `
			<div class="panel-header comma-modal-header">
				<span class="panel-title-text">AI Provider Settings</span>
			</div>
			<div class="panel-content comma-modal-body comma-ai-form">
				<label class="comma-field">
					<span>Provider Preset</span>
					<select id="ai-preset-select"></select>
				</label>
				<label class="comma-field">
					<span>Base URL (OpenAI-compatible /v1)</span>
					<input type="url" id="ai-base-url" placeholder="e.g. https://api.groq.com/openai/v1, https://integrate.api.nvidia.com/v1, https://api.deepseek.com/v1" />
				</label>
				<label class="comma-field">
					<span>Model</span>
					<input type="text" id="ai-model" placeholder="Enter model name (e.g. llama-3.3-70b-versatile, deepseek-chat, gemini-2.5-flash, qwen2.5-coder:7b)" />
				</label>
				<label class="comma-field">
					<span>API Key (Bearer token — transient in memory unless checked below)</span>
					<input type="password" id="ai-api-key" placeholder="API key / Bearer token (optional for local llama.cpp/Ollama)" />
				</label>
				<label class="comma-check-row">
					<input type="checkbox" id="ai-remember-key" />
					<span>Remember API key in local browser storage</span>
				</label>
				<div class="comma-field-grid">
					<label class="comma-field">
						<span>Completion Mode</span>
						<select id="ai-mode">
							<option value="chat">Chat (/chat/completions)</option>
							<option value="fim">FIM (/completions)</option>
						</select>
					</label>
					<label class="comma-field">
						<span>Context Budget (tokens)</span>
						<input type="number" id="ai-context-tokens" min="1024" max="131072" step="512" />
					</label>
				</div>
				<div id="ai-fim-fields" class="comma-fim-fields">
					<label class="comma-field">
						<span>FIM Prefix</span>
						<input type="text" id="ai-fim-prefix" />
					</label>
					<label class="comma-field">
						<span>FIM Suffix</span>
						<input type="text" id="ai-fim-suffix" />
					</label>
					<label class="comma-field">
						<span>FIM Middle</span>
						<input type="text" id="ai-fim-middle" />
					</label>
				</div>
				<div class="comma-field-grid">
					<label class="comma-check-row">
						<input type="checkbox" id="ai-ghost-enabled" />
						<span>Auto Ghost Text (Tab to accept)</span>
					</label>
					<label class="comma-field">
						<span>Ghost Debounce (ms)</span>
						<input type="number" id="ai-ghost-debounce" min="150" max="2000" step="50" />
					</label>
				</div>
				<label class="comma-check-row">
					<input type="checkbox" id="ai-disable-thinking" />
					<span>Disable reasoning &lt;think&gt; tokens for faster inline/JSON replies</span>
				</label>
				<div id="ai-test-status" class="comma-ai-test-status hidden"></div>
			</div>
			<div class="comma-modal-actions">
				<button type="button" id="ai-btn-test">Test Connection</button>
				<span style="flex:1"></span>
				<button type="button" id="ai-btn-cancel">Cancel</button>
				<button type="button" id="ai-btn-save" class="primary">Save Settings</button>
			</div>
		`;

		backdrop.appendChild(dialog);
		document.body.appendChild(backdrop);

		const presetEl = dialog.querySelector<HTMLSelectElement>('#ai-preset-select')!;
		const baseUrlEl = dialog.querySelector<HTMLInputElement>('#ai-base-url')!;
		const modelEl = dialog.querySelector<HTMLInputElement>('#ai-model')!;
		const apiKeyEl = dialog.querySelector<HTMLInputElement>('#ai-api-key')!;
		const rememberKeyEl = dialog.querySelector<HTMLInputElement>('#ai-remember-key')!;
		const modeEl = dialog.querySelector<HTMLSelectElement>('#ai-mode')!;
		const contextTokensEl = dialog.querySelector<HTMLInputElement>('#ai-context-tokens')!;
		const fimFieldsEl = dialog.querySelector<HTMLElement>('#ai-fim-fields')!;
		const fimPrefixEl = dialog.querySelector<HTMLInputElement>('#ai-fim-prefix')!;
		const fimSuffixEl = dialog.querySelector<HTMLInputElement>('#ai-fim-suffix')!;
		const fimMiddleEl = dialog.querySelector<HTMLInputElement>('#ai-fim-middle')!;
		const ghostEnabledEl = dialog.querySelector<HTMLInputElement>('#ai-ghost-enabled')!;
		const ghostDebounceEl = dialog.querySelector<HTMLInputElement>('#ai-ghost-debounce')!;
		const disableThinkingEl = dialog.querySelector<HTMLInputElement>('#ai-disable-thinking')!;
		const testStatusEl = dialog.querySelector<HTMLElement>('#ai-test-status')!;

		for (const [id, info] of Object.entries(AI_PRESETS)) {
			const opt = document.createElement('option');
			opt.value = id;
			opt.textContent = info.label;
			presetEl.appendChild(opt);
		}

		const syncFimVisibility = () => {
			fimFieldsEl.classList.toggle('hidden', modeEl.value !== 'fim');
		};

		const applyToInputs = (s: AISettings) => {
			presetEl.value = s.preset;
			baseUrlEl.value = s.baseUrl;
			modelEl.value = s.model;
			apiKeyEl.value = s.apiKey;
			rememberKeyEl.checked = s.rememberApiKey;
			modeEl.value = s.mode;
			contextTokensEl.value = String(s.maxContextTokens);
			fimPrefixEl.value = s.fimPrefix;
			fimSuffixEl.value = s.fimSuffix;
			fimMiddleEl.value = s.fimMiddle;
			ghostEnabledEl.checked = s.ghostEnabled;
			ghostDebounceEl.value = String(s.ghostDebounceMs);
			disableThinkingEl.checked = s.disableThinking;
			syncFimVisibility();
		};

		const readFromInputs = (): AISettings => ({
			preset: presetEl.value as AIProviderPresetId,
			baseUrl: baseUrlEl.value.trim(),
			model: modelEl.value.trim(),
			apiKey: apiKeyEl.value.trim(),
			rememberApiKey: rememberKeyEl.checked,
			mode: modeEl.value === 'fim' ? 'fim' : 'chat',
			maxContextTokens: Math.max(1024, Number(contextTokensEl.value) || 8192),
			fimPrefix: fimPrefixEl.value || '<|fim_prefix|>',
			fimSuffix: fimSuffixEl.value || '<|fim_suffix|>',
			fimMiddle: fimMiddleEl.value || '<|fim_middle|>',
			ghostEnabled: ghostEnabledEl.checked,
			ghostDebounceMs: Math.max(150, Number(ghostDebounceEl.value) || 450),
			disableThinking: disableThinkingEl.checked,
		});

		applyToInputs(current);

		presetEl.addEventListener('change', () => {
			const id = presetEl.value as AIProviderPresetId;
			const p = AI_PRESETS[id];
			baseUrlEl.value = p.baseUrl;
			modelEl.value = p.model;
			modeEl.value = p.mode;
			disableThinkingEl.checked = p.disableThinking;
			contextTokensEl.value = String(p.maxContextTokens);
			fimPrefixEl.value = p.fimPrefix;
			fimSuffixEl.value = p.fimSuffix;
			fimMiddleEl.value = p.fimMiddle;
			syncFimVisibility();
		});

		modeEl.addEventListener('change', syncFimVisibility);

		dialog.querySelector('#ai-btn-test')?.addEventListener('click', async () => {
			const draft = readFromInputs();
			testStatusEl.className = 'comma-ai-test-status info';
			testStatusEl.textContent = 'Testing connection...';
			const res = await testAIConnection(draft);
			if (res.ok) {
				testStatusEl.className = 'comma-ai-test-status success';
				testStatusEl.textContent = `Connected in ${res.latencyMs}ms — "${res.reply ?? 'OK'}"`;
			} else {
				testStatusEl.className = 'comma-ai-test-status error';
				testStatusEl.textContent = `Failed: ${res.error ?? 'Unknown error'}`;
			}
		});

		const finish = (result: AISettings | null) => {
			window.removeEventListener('keydown', onKeyDown);
			backdrop.remove();
			resolve(result);
		};

		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				finish(null);
			}
		};

		dialog.querySelector('#ai-btn-cancel')?.addEventListener('click', () => finish(null));
		dialog.querySelector('#ai-btn-save')?.addEventListener('click', () => {
			const saved = saveAISettings(readFromInputs());
			finish(saved);
		});
		backdrop.addEventListener('click', (e) => {
			if (e.target === backdrop) finish(null);
		});
		window.addEventListener('keydown', onKeyDown);
	});
}
