import { Extension } from '@tiptap/core';
import { hasGhostText } from './ghost-text';

const INDENTABLE_TYPES = ['paragraph', 'heading', 'blockquote'] as const;
const MIN_INDENT = 0;
const MAX_INDENT = 6;

declare module '@tiptap/core' {
	interface Commands<ReturnType> {
		indentBlock: {
			indentBlock: () => ReturnType;
			outdentBlock: () => ReturnType;
		};
	}
}

export const IndentExtension = Extension.create({
	name: 'indentBlock',

	addGlobalAttributes() {
		return [
			{
				types: [...INDENTABLE_TYPES],
				attributes: {
					indent: {
						default: 0,
						parseHTML: (element) => {
							const raw = element.getAttribute('data-indent');
							const parsed = raw ? Number(raw) : 0;
							return Number.isFinite(parsed)
								? Math.max(MIN_INDENT, Math.min(MAX_INDENT, parsed))
								: 0;
						},
						renderHTML: (attributes) => {
							const level = Number(attributes.indent ?? 0);
							if (!level || level <= 0) return {};
							return { 'data-indent': String(level) };
						},
					},
				},
			},
		];
	},

	addCommands() {
		return {
			indentBlock:
				() =>
				({ state, tr, dispatch, commands }) => {
					if (this.editor.isActive('listItem')) {
						return commands.sinkListItem('listItem');
					}

					const { from, to } = state.selection;
					let changed = false;

					state.doc.nodesBetween(from, to, (node, pos) => {
						if (
							INDENTABLE_TYPES.includes(
								node.type.name as (typeof INDENTABLE_TYPES)[number]
							)
						) {
							const current = Number(node.attrs.indent ?? 0);
							if (current < MAX_INDENT) {
								tr.setNodeMarkup(pos, undefined, {
									...node.attrs,
									indent: current + 1,
								});
								changed = true;
							}
						}
					});

					if (changed && dispatch) {
						dispatch(tr);
					}
					return changed;
				},

			outdentBlock:
				() =>
				({ state, tr, dispatch, commands }) => {
					if (this.editor.isActive('listItem')) {
						return commands.liftListItem('listItem');
					}

					const { from, to } = state.selection;
					let changed = false;

					state.doc.nodesBetween(from, to, (node, pos) => {
						if (
							INDENTABLE_TYPES.includes(
								node.type.name as (typeof INDENTABLE_TYPES)[number]
							)
						) {
							const current = Number(node.attrs.indent ?? 0);
							if (current > MIN_INDENT) {
								tr.setNodeMarkup(pos, undefined, {
									...node.attrs,
									indent: current - 1,
								});
								changed = true;
							}
						}
					});

					if (changed && dispatch) {
						dispatch(tr);
					}
					return changed;
				},
		};
	},

	addKeyboardShortcuts() {
		return {
			Tab: () => {
				if (hasGhostText(this.editor)) return false;
				if (this.editor.isActive('table')) return false;
				return this.editor.commands.indentBlock();
			},
			'Shift-Tab': () => {
				if (this.editor.isActive('table')) return false;
				return this.editor.commands.outdentBlock();
			},
		};
	},
});
