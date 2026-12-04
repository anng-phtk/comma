import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { eventBus } from '../core/eventBus';

export interface GhostTextState {
	text: string;
	pos: number;
}

export const ghostTextPluginKey = new PluginKey<GhostTextState | null>('ghostText');

export function setGhostText(editor: Editor, text: string, pos: number): void {
	if (!text) {
		clearGhostText(editor);
		return;
	}
	const tr = editor.state.tr.setMeta(ghostTextPluginKey, { text, pos });
	editor.view.dispatch(tr);
}

export function clearGhostText(editor: Editor): void {
	const current = ghostTextPluginKey.getState(editor.state);
	if (!current) return;
	const tr = editor.state.tr.setMeta(ghostTextPluginKey, null);
	editor.view.dispatch(tr);
}

export function hasGhostText(editor: Editor): boolean {
	const current = ghostTextPluginKey.getState(editor.state);
	return Boolean(current && current.text);
}

export function acceptGhostText(editor: Editor): boolean {
	const current = ghostTextPluginKey.getState(editor.state);
	if (!current || !current.text) return false;

	const tr = editor.state.tr
		.insertText(current.text, current.pos)
		.setMeta(ghostTextPluginKey, null);
	editor.view.dispatch(tr);
	return true;
}

export const GhostTextExtension = Extension.create({
	name: 'ghostText',

	addProseMirrorPlugins() {
		return [
			new Plugin<GhostTextState | null>({
				key: ghostTextPluginKey,
				state: {
					init: () => null,
					apply(tr, prev) {
						const meta = tr.getMeta(ghostTextPluginKey) as
							| GhostTextState
							| null
							| undefined;
						if (meta !== undefined) {
							return meta;
						}
						if (tr.docChanged || tr.selectionSet) {
							return null;
						}
						return prev;
					},
				},
				props: {
					decorations(state) {
						const ghost = ghostTextPluginKey.getState(state);
						if (!ghost || !ghost.text) {
							return DecorationSet.empty;
						}
						const clampedPos = Math.max(
							0,
							Math.min(ghost.pos, state.doc.content.size)
						);
						const widget = Decoration.widget(
							clampedPos,
							() => {
								const span = document.createElement('span');
								span.className = 'comma-ghost-text';
								span.setAttribute('aria-hidden', 'true');
								span.textContent = ghost.text;
								return span;
							},
							{ side: 1 }
						);
						return DecorationSet.create(state.doc, [widget]);
					},
				},
			}),
		];
	},

	addKeyboardShortcuts() {
		return {
			Tab: () => acceptGhostText(this.editor),
			Escape: () => {
				if (!hasGhostText(this.editor)) return false;
				clearGhostText(this.editor);
				return true;
			},
			'Alt-\\': () => {
				eventBus.emit('ai:ghost-trigger', {});
				return true;
			},
			'Ctrl-Space': () => {
				eventBus.emit('ai:ghost-trigger', {});
				return true;
			},
		};
	},
});
