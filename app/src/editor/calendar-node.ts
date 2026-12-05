import { mergeAttributes, Node } from '@tiptap/core';
import calendarjs from '@calendarjs/ce';
import '@calendarjs/ce/dist/style.css';

import type { CalendarEventItem } from '../contracts/metadata-contracts';

interface CalendarStatePayload {
	selectedDate: string;
	events: CalendarEventItem[];
}

declare module '@tiptap/core' {
	interface Commands<ReturnType> {
		calendarBlock: {
			insertCalendarBlock: (title?: string) => ReturnType;
		};
	}
}

function makeId(prefix: string): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
	}
	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function todayIsoDate(): string {
	const d = new Date();
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

function createDefaultCalendarPayload(): CalendarStatePayload {
	return {
		selectedDate: todayIsoDate(),
		events: [],
	};
}

function parseCalendarPayload(raw: unknown): CalendarStatePayload {
	if (typeof raw === 'string' && raw.trim()) {
		try {
			const parsed = JSON.parse(raw) as Partial<CalendarStatePayload>;
			return {
				selectedDate:
					typeof parsed.selectedDate === 'string' && parsed.selectedDate
						? parsed.selectedDate.slice(0, 10)
						: todayIsoDate(),
				events: Array.isArray(parsed.events) ? parsed.events : [],
			};
		} catch {
			// fallback below
		}
	}
	return createDefaultCalendarPayload();
}

export const CalendarNode = Node.create({
	name: 'calendarBlock',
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
					'data-widget-id': attrs.widgetId || makeId('cal'),
				}),
			},
			title: {
				default: 'Schedule & Milestones',
				parseHTML: (el) =>
					el.getAttribute('data-widget-title') || 'Schedule & Milestones',
				renderHTML: (attrs) => ({
					'data-widget-title': attrs.title || 'Schedule & Milestones',
				}),
			},
			calendarData: {
				default: JSON.stringify(createDefaultCalendarPayload()),
				parseHTML: (el) =>
					el.getAttribute('data-widget-data') ||
					JSON.stringify(createDefaultCalendarPayload()),
				renderHTML: (attrs) => ({
					'data-widget-data':
						attrs.calendarData || JSON.stringify(createDefaultCalendarPayload()),
				}),
			},
		};
	},

	parseHTML() {
		return [
			{
				tag: 'div[data-comma-widget="calendar"]',
			},
		];
	},

	renderHTML({ HTMLAttributes }) {
		return [
			'div',
			mergeAttributes(HTMLAttributes, {
				'data-comma-widget': 'calendar',
				class: 'comma-widget-block comma-calendar-block',
			}),
		];
	},

	addCommands() {
		return {
			insertCalendarBlock:
				(title?: string) =>
				({ chain }) => {
					return chain()
						.insertContent([
							{
								type: this.name,
								attrs: {
									widgetId: makeId('cal'),
									title: title || 'Schedule & Milestones',
									calendarData: JSON.stringify(createDefaultCalendarPayload()),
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
			let state = parseCalendarPayload(currentNode.attrs.calendarData);

			const dom = document.createElement('div');
			dom.className = 'comma-widget-block comma-calendar-block';
			dom.setAttribute('data-comma-widget', 'calendar');
			dom.setAttribute('contenteditable', 'false');

			const header = document.createElement('div');
			header.className = 'comma-widget-header';

			const badge = document.createElement('span');
			badge.className = 'comma-widget-badge';
			badge.textContent = '📅 CALENDAR';

			const titleInput = document.createElement('input');
			titleInput.type = 'text';
			titleInput.className = 'comma-widget-title-input';
			titleInput.value = String(currentNode.attrs.title || 'Schedule & Milestones');

			const dateBadge = document.createElement('span');
			dateBadge.className = 'comma-cal-date-chip';
			dateBadge.textContent = state.selectedDate;

			const deleteBtn = document.createElement('button');
			deleteBtn.type = 'button';
			deleteBtn.className = 'danger';
			deleteBtn.textContent = '×';
			deleteBtn.title = 'Remove calendar block';

			const controls = document.createElement('div');
			controls.className = 'comma-widget-controls';
			controls.append(dateBadge, deleteBtn);

			header.append(badge, titleInput, controls);

			const body = document.createElement('div');
			body.className = 'comma-calendar-body';

			const calMount = document.createElement('div');
			calMount.className = 'comma-calendar-mount';

			const sidePane = document.createElement('div');
			sidePane.className = 'comma-calendar-events';

			const form = document.createElement('div');
			form.className = 'comma-cal-event-form';

			const evTitleInput = document.createElement('input');
			evTitleInput.type = 'text';
			evTitleInput.placeholder = 'Event or milestone title...';

			const evNotesInput = document.createElement('input');
			evNotesInput.type = 'text';
			evNotesInput.placeholder = 'Notes (optional)';

			const addEvBtn = document.createElement('button');
			addEvBtn.type = 'button';
			addEvBtn.className = 'primary';
			addEvBtn.textContent = '+ Add';

			form.append(evTitleInput, evNotesInput, addEvBtn);

			const listEl = document.createElement('div');
			listEl.className = 'comma-cal-event-list';

			sidePane.append(form, listEl);
			body.append(calMount, sidePane);
			dom.append(header, body);

			const commit = () => {
				const pos = typeof getPos === 'function' ? getPos() : undefined;
				if (typeof pos !== 'number') return;

				const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
					...currentNode.attrs,
					title: titleInput.value.trim() || 'Schedule & Milestones',
					calendarData: JSON.stringify(state),
				});
				editor.view.dispatch(tr);
			};

			const renderEvents = () => {
				dateBadge.textContent = state.selectedDate;
				listEl.innerHTML = '';

				const dayEvents = state.events.filter((e) => e.date === state.selectedDate);
				const otherEvents = state.events.filter((e) => e.date !== state.selectedDate);

				const renderSection = (label: string, items: CalendarEventItem[]) => {
					const head = document.createElement('div');
					head.className = 'comma-subhead';
					head.textContent = label;
					listEl.appendChild(head);

					if (items.length === 0) {
						const empty = document.createElement('p');
						empty.className = 'rail-hint';
						empty.textContent = 'No events for this date.';
						listEl.appendChild(empty);
						return;
					}

					for (const ev of items) {
						const row = document.createElement('div');
						row.className = 'comma-cal-event-item';

						const info = document.createElement('div');
						info.className = 'comma-cal-event-info';

						const titleLine = document.createElement('div');
						titleLine.className = 'comma-cal-event-title';
						titleLine.textContent = `${ev.date} · ${ev.title}`;
						info.appendChild(titleLine);

						if (ev.notes) {
							const notesLine = document.createElement('div');
							notesLine.className = 'comma-cal-event-notes';
							notesLine.textContent = ev.notes;
							info.appendChild(notesLine);
						}

						const delEv = document.createElement('button');
						delEv.type = 'button';
						delEv.className = 'comma-icon-del';
						delEv.textContent = '×';
						delEv.title = 'Remove event';
						delEv.addEventListener('click', () => {
							state = {
								...state,
								events: state.events.filter((item) => item.id !== ev.id),
							};
							commit();
							renderEvents();
						});

						row.append(info, delEv);
						listEl.appendChild(row);
					}
				};

				renderSection(`Events on ${state.selectedDate}`, dayEvents);
				if (otherEvents.length > 0) {
					renderSection('Other Scheduled Dates', otherEvents);
				}
			};

			let destroyed = false;

			const fixCalendarIcons = () => {
				const navBtns = calMount.querySelectorAll<HTMLButtonElement>(
					'.lm-calendar-navigation button, .lm-calendar-icon'
				);
				navBtns.forEach((btn) => {
					const txt = (btn.textContent ?? '').trim();
					if (txt === 'expand_less' || txt === 'chevron_left') {
						btn.textContent = '‹';
						btn.title = 'Previous';
					} else if (txt === 'expand_more' || txt === 'chevron_right') {
						btn.textContent = '›';
						btn.title = 'Next';
					}
				});
			};

			// Mount after ProseMirror attaches dom to document so LemonadeJS onload populates days
			requestAnimationFrame(() => {
				if (destroyed) return;
				calendarjs.Calendar(calMount, {
					type: 'inline',
					grid: true,
					footer: false,
					value: state.selectedDate,
					onchange: (_self, value) => {
						const normalized = String(value).slice(0, 10);
						if (normalized) {
							state = { ...state, selectedDate: normalized };
							commit();
							renderEvents();
						}
					},
				});
				fixCalendarIcons();
			});

			const addEvent = () => {
				const title = evTitleInput.value.trim();
				if (!title) return;
				const notes = evNotesInput.value.trim();
				const item: CalendarEventItem = {
					id: makeId('ev'),
					date: state.selectedDate,
					title,
					...(notes ? { notes } : {}),
				};
				state = {
					...state,
					events: [...state.events, item].sort((a, b) =>
						a.date.localeCompare(b.date)
					),
				};
				evTitleInput.value = '';
				evNotesInput.value = '';
				commit();
				renderEvents();
			};

			addEvBtn.addEventListener('click', addEvent);
			evTitleInput.addEventListener('keydown', (e) => {
				if (e.key === 'Enter') {
					e.preventDefault();
					addEvent();
				}
			});
			titleInput.addEventListener('change', () => commit());
			deleteBtn.addEventListener('click', () => {
				const pos = typeof getPos === 'function' ? getPos() : undefined;
				if (typeof pos !== 'number') return;
				const tr = editor.state.tr.delete(pos, pos + currentNode.nodeSize);
				editor.view.dispatch(tr);
			});

			renderEvents();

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
						titleInput.value !==
							String(updatedNode.attrs.title || 'Schedule & Milestones')
					) {
						titleInput.value = String(
							updatedNode.attrs.title || 'Schedule & Milestones'
						);
					}
					return true;
				},
				destroy() {
					destroyed = true;
				},
			};
		};
	},
});
