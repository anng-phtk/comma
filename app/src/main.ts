import { Toolbar } from './components/toolbar';
import { EditorView } from './components/editor-view';
import { RightRail } from './components/right-rail';
import { Toast } from './components/toast';
import { eventBus } from './core/eventBus';

const toolbar = new Toolbar('toolbar-container', '/components/toolbar.html');
const editorView = new EditorView('editor-container', '/components/editor-view.html');
const rightRail = new RightRail('comment-rail-container', '/components/right-rail.html');
const toast = new Toast('toast-container', '/components/toast.html');

document.addEventListener('DOMContentLoaded', async () => {
	await Promise.all([toolbar.init(), rightRail.init(), toast.init()]);
	await editorView.init();
	eventBus.emit('toast:show', {
		message: 'Editor initialized',
		type: 'success',
	});
});
