import type { AppEvents } from '../contracts/appEvents';

export interface ActivityEntry {
	id: string;
	label: string;
	status: 'running' | 'completed' | 'failed';
	startedAt: number;
	endedAt?: number;
	error?: string;
}

class EventBus {
	private handlers: Map<keyof AppEvents, Set<(data: never) => void>> = new Map();
	private activities: Map<string, ActivityEntry> = new Map();

	addListener<K extends keyof AppEvents>(
		eventName: K,
		cb: (data: AppEvents[K]) => void
	): () => void {
		if (!this.handlers.has(eventName)) {
			this.handlers.set(eventName, new Set());
		}
		this.handlers.get(eventName)?.add(cb as (data: never) => void);
		return () => {
			this.handlers.get(eventName)?.delete(cb as (data: never) => void);
		};
	}

	emit<K extends keyof AppEvents>(eventName: K, data: AppEvents[K]): void {
		this.handlers.get(eventName)?.forEach((cb) => {
			(cb as (payload: AppEvents[K]) => void)(data);
		});
	}

	startActivity(label: string, id?: string): string {
		const activityId =
			id ??
			`${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		const entry: ActivityEntry = {
			id: activityId,
			label,
			status: 'running',
			startedAt: Date.now(),
		};
		this.activities.set(activityId, entry);
		this.emit('activity:started', { id: activityId, label });
		return activityId;
	}

	endActivity(id: string): void {
		const entry = this.activities.get(id);
		if (!entry) return;
		entry.status = 'completed';
		entry.endedAt = Date.now();
		this.activities.delete(id);
		this.emit('activity:completed', { id, label: entry.label });
	}

	failActivity(id: string, error: string): void {
		const entry = this.activities.get(id);
		if (!entry) return;
		entry.status = 'failed';
		entry.endedAt = Date.now();
		entry.error = error;
		this.activities.delete(id);
		this.emit('activity:failed', { id, label: entry.label, error });
	}

	getActiveActivities(): ActivityEntry[] {
		return Array.from(this.activities.values());
	}
}

export const eventBus = new EventBus();
