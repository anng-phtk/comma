import { Mark, mergeAttributes, type Editor } from '@tiptap/core';

export interface CommentMarkOptions {
	HTMLAttributes: Record<string, unknown>;
}

declare module '@tiptap/core' {
	interface Commands<ReturnType> {
		commentMark: {
			setCommentMark: (commentId: string) => ReturnType;
			unsetCommentMarkById: (commentId: string) => ReturnType;
		};
	}
}

export const CommentMark = Mark.create<CommentMarkOptions>({
	name: 'commentMark',
	inclusive: false,
	excludes: '',

	addOptions() {
		return {
			HTMLAttributes: {},
		};
	},

	addAttributes() {
		return {
			commentId: {
				default: null,
				parseHTML: (element) => element.getAttribute('data-comment-id'),
				renderHTML: (attributes) => {
					if (!attributes.commentId) return {};
					return { 'data-comment-id': String(attributes.commentId) };
				},
			},
		};
	},

	parseHTML() {
		return [
			{
				tag: 'mark[data-comment-id]',
			},
		];
	},

	renderHTML({ HTMLAttributes }) {
		return [
			'mark',
			mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
				class: 'comma-comment-highlight',
			}),
			0,
		];
	},

	addCommands() {
		return {
			setCommentMark:
				(commentId: string) =>
				({ commands }) => {
					return commands.setMark(this.name, { commentId });
				},

			unsetCommentMarkById:
				(commentId: string) =>
				({ state, tr, dispatch }) => {
					const markType = state.schema.marks[this.name];
					if (!markType) return false;

					let modified = false;
					state.doc.descendants((node, pos) => {
						if (!node.isText) return;
						const matching = node.marks.filter(
							(m) => m.type === markType && m.attrs.commentId === commentId
						);
						for (const mark of matching) {
							tr.removeMark(pos, pos + node.nodeSize, mark);
							modified = true;
						}
					});

					if (modified && dispatch) {
						dispatch(tr);
					}
					return modified;
				},
		};
	},
});

export function removeCommentHighlight(editor: Editor, commentId: string): void {
	editor.commands.unsetCommentMarkById(commentId);
}
