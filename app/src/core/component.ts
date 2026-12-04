export abstract class Component {
	protected container: HTMLElement;
	protected elements = new Map<string, HTMLElement>();
	protected isMounted = false;

	constructor(
		protected containerId: string,
		protected pathToHTML: string
	) {
		const el = document.getElementById(containerId);
		if (!el) {
			throw new Error(`Container element "${containerId}" not found`);
		}
		this.container = el;
	}

	private async loadTemplate(): Promise<void> {
		try {
			const response = await fetch(this.pathToHTML);
			if (!response.ok) {
				throw new Error(`Failed to load template: ${this.pathToHTML}`);
			}
			const html = await response.text();
			this.container.innerHTML = html;
			this.cacheElements(this.container);
		} catch (error) {
			console.error(
				`Component: Error loading template for ${this.constructor.name}`,
				error
			);
			this.container.innerHTML = `<p>Error loading component.</p>`;
		}
	}

	protected cacheElements(rootElement: HTMLElement): void {
		const walk = (node: Node) => {
			if (node.nodeType === Node.ELEMENT_NODE) {
				const el = node as HTMLElement;
				if (el.id) {
					this.elements.set(el.id, el);
				}
			}
			for (const child of node.childNodes) {
				walk(child);
			}
		};
		walk(rootElement);
	}

	async mount(): Promise<void> {
		this.isMounted = true;
		this.bindEvents();
		this.onMount();
		this.onMounted();
	}

	async init(): Promise<void> {
		await this.loadTemplate();
		await this.mount();
	}

	async unmount(): Promise<void> {
		this.isMounted = false;
		this.onUnmount();
		this.onUnmounted();
		this.elements.clear();
	}

	protected getContainer(): HTMLElement {
		return this.container;
	}

	protected getElementById(id: string): HTMLElement {
		return this.container.querySelector(`#${id}`) as HTMLElement;
	}

	protected querySelector(selector: string): HTMLElement | null {
		return this.container.querySelector(selector) as HTMLElement | null;
	}

	protected abstract bindEvents(): void;

	protected onMount(): void {}

	protected onMounted(): void {}

	protected onUnmount(): void {}

	protected onUnmounted(): void {}
}
