import type { BrowserApi } from '@src/lib/Browser';
import { Browser } from '@src/lib/Browser';

const HINT_KEYS = 'asdfghjklqwertyuiopzxcvbnm';
const SCROLL_STEP = 40;
const DRAG_THRESHOLD = 4;
const SCROLLABLE_OVERFLOW = /^(auto|scroll|overlay)$/;
const CLICKABLE_SELECTOR = [
  'a[href]',
  'button',
  '[ng-click]',
  '[go-click]',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  '[role="button"]',
  '[role="link"]',
  '[onclick]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

type Hint = {
  element: HTMLElement;
  label: string;
  badge: HTMLSpanElement;
};

type HintMode = 'click' | 'copy' | 'scroll';

export class VimMode {
  private active = false;
  private hintsVisible = false;
  private typedLabel = '';
  private host: HTMLDivElement | undefined;
  private hintContainer: HTMLDivElement | undefined;
  private statusBar: HTMLDivElement | undefined;
  private dragHandle: HTMLElement | undefined;
  private collapseButton: HTMLButtonElement | undefined;
  private statusButton: HTMLButtonElement | undefined;
  private hints: Hint[] = [];
  private hintMode: HintMode = 'click';
  private scrollTarget: HTMLElement | null = null;
  private collapsed = true;
  private hovered = false;
  private suppressNextClick = false;
  private dragCleanup: (() => void) | undefined;

  constructor(
    private readonly page: Document,
    private readonly browser: BrowserApi = Browser,
  ) {}

  enable(): void {
    if (!this.active) {
      this.active = true;
      this.createOverlay();
      this.page.addEventListener('keydown', this.onKeyDown, true);
      this.updateStatus();
    }
  }

  toggle(): boolean {
    if (this.active) {
      this.disable();
      return false;
    }
    this.enable();
    return true;
  }

  isActive(): boolean {
    return this.active;
  }

  private createOverlay(): void {
    const host = this.page.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        #overlay { position: fixed; inset: 0; pointer-events: none; }
        #hints { position: fixed; inset: 0; }
        .hint {
          position: fixed; padding: 2px 5px; border: 1px solid #9a6700;
          border-radius: 4px; background: #facc15; color: #111;
          font: 700 12px/16px monospace; box-shadow: 0 1px 4px #0008;
        }
        #status-bar {
          position: fixed; top: 12px; right: 12px; pointer-events: auto;
          display: inline-flex; align-items: center; gap: 6px;
          border: 1px solid #22d3ee; border-radius: 6px; padding: 4px 8px;
          background: #111827; color: #cffafe;
          font: 600 12px/16px system-ui, sans-serif; box-shadow: 0 2px 8px #0008;
          user-select: none;
        }
        #drag-handle {
          cursor: grab; color: #67e8f9; padding: 2px; line-height: 1;
        }
        #drag-handle:active { cursor: grabbing; }
        #collapse, #status {
          border: 0; background: transparent; color: inherit; font: inherit;
          padding: 2px 4px; cursor: pointer;
        }
      </style>
      <div id="overlay">
        <div id="hints"></div>
        <div id="status-bar">
          <span id="drag-handle" aria-hidden="true">⋮⋮</span>
          <button id="collapse" type="button" aria-expanded="false" aria-label="Expand instructions">▸</button>
          <button id="status" type="button" aria-label="Disable Vim mode"></button>
        </div>
      </div>`;
    this.page.documentElement.appendChild(host);
    this.host = host;
    this.hintContainer = shadow.querySelector<HTMLDivElement>('#hints')!;
    this.statusBar = shadow.querySelector<HTMLDivElement>('#status-bar')!;
    this.dragHandle = shadow.querySelector<HTMLElement>('#drag-handle')!;
    this.collapseButton = shadow.querySelector<HTMLButtonElement>('#collapse')!;
    this.statusButton = shadow.querySelector<HTMLButtonElement>('#status')!;
    this.statusBar.addEventListener('mouseenter', this.onStatusMouseEnter);
    this.statusBar.addEventListener('mouseleave', this.onStatusMouseLeave);
    this.statusBar.addEventListener('pointerdown', this.onStatusPointerDown);
    this.collapseButton.addEventListener('click', event => {
      if (this.shouldIgnoreClick(event)) {
        return;
      }
      this.toggleInstructions();
    });
    this.statusButton.addEventListener('click', event => {
      if (this.shouldIgnoreClick(event)) {
        return;
      }
      this.disable();
    });
    this.updateStatus();
  }

  private disable(): void {
    this.active = false;
    this.hintsVisible = false;
    this.typedLabel = '';
    this.hints = [];
    this.scrollTarget = null;
    this.collapsed = true;
    this.hovered = false;
    this.suppressNextClick = false;
    this.dragCleanup?.();
    this.dragCleanup = undefined;
    this.page.removeEventListener('keydown', this.onKeyDown, true);
    this.page.removeEventListener('scroll', this.updateHintPositions, true);
    this.page.defaultView?.removeEventListener('resize', this.updateHintPositions);
    this.host?.remove();
    this.host = undefined;
    this.hintContainer = undefined;
    this.statusBar = undefined;
    this.dragHandle = undefined;
    this.collapseButton = undefined;
    this.statusButton = undefined;
  }

  private showHints(mode: 'click' | 'copy' = 'click'): void {
    if (!this.active || !this.hintContainer) {
      return;
    }
    this.hintsVisible = true;
    this.typedLabel = '';
    this.hintMode = mode;
    this.hintContainer.replaceChildren();
    const elements = this.visibleClickableElements();
    this.hints = elements
      .map((element, index) => {
        const badge = this.page.createElement('span');
        badge.className = 'hint';
        const label = this.labelFor(index, elements.length);
        badge.textContent = label;
        this.hintContainer?.appendChild(badge);
        return { element, label, badge };
      });
    this.updateHintPositions();
    this.page.addEventListener('scroll', this.updateHintPositions, true);
    this.page.defaultView?.addEventListener('resize', this.updateHintPositions);
    this.updateStatus();
  }

  private showScrollTargets(): void {
    if (!this.active || !this.hintContainer) {
      return;
    }
    this.hintsVisible = true;
    this.typedLabel = '';
    this.hintMode = 'scroll';
    this.hintContainer.replaceChildren();
    const targets = [
      this.page.documentElement,
      ...this.visibleScrollableElements(),
    ];
    this.hints = targets.map((element, index) => {
      const badge = this.page.createElement('span');
      badge.className = 'hint';
      const label = this.labelFor(index, targets.length);
      badge.textContent = label;
      this.hintContainer?.appendChild(badge);
      return { element, label, badge };
    });
    this.updateHintPositions();
    this.page.addEventListener('scroll', this.updateHintPositions, true);
    this.page.defaultView?.addEventListener('resize', this.updateHintPositions);
    this.updateStatus();
  }

  private visibleClickableElements(): HTMLElement[] {
    return [...this.page.querySelectorAll<HTMLElement>(CLICKABLE_SELECTOR)]
      .filter(element => this.isVisible(element) && !this.host?.contains(element));
  }

  private visibleScrollableElements(): HTMLElement[] {
    return [...this.page.querySelectorAll<HTMLElement>('*')]
      .filter(element => element !== this.page.body
        && element !== this.page.documentElement
        && !this.host?.contains(element)
        && this.isVisible(element, false)
        && this.isScrollable(element));
  }

  private hideHints(): void {
    this.hintsVisible = false;
    this.typedLabel = '';
    this.hints = [];
    this.hintContainer?.replaceChildren();
    this.page.removeEventListener('scroll', this.updateHintPositions, true);
    this.page.defaultView?.removeEventListener('resize', this.updateHintPositions);
    this.updateStatus();
  }

  private updateStatus(): void {
    if (!this.statusButton) {
      return;
    }
    if (this.collapseButton) {
      this.collapseButton.setAttribute('aria-expanded', String(!this.collapsed));
      this.collapseButton.setAttribute(
        'aria-label',
        this.collapsed ? 'Expand instructions' : 'Collapse instructions',
      );
      this.collapseButton.textContent = this.collapsed ? '▸' : '▾';
    }
    if (this.hintsVisible) {
      this.statusButton.textContent = this.hintMode === 'scroll'
        ? 'Vim mode · choose a scroll target · Esc to cancel'
        : this.hintMode === 'copy'
          ? 'Vim mode · type a hint to copy · Esc to cancel'
          : 'Vim mode · type a hint to activate · Esc to cancel';
      return;
    }
    if (this.collapsed && !this.hovered) {
      this.statusButton.textContent = 'Vim mode ON';
      return;
    }
    const targetName = this.scrollTarget
      ? this.scrollTarget.id || this.scrollTarget.tagName.toLowerCase()
      : 'page';
    this.statusButton.textContent = `Vim mode ON · target: ${targetName} · j/k one step, u/d half a page, h/l half a page horizontally · w target, f activate, y copy · ? toggles instructions · click to turn off`;
  }

  private toggleInstructions(): void {
    this.collapsed = !this.collapsed;
    this.updateStatus();
  }

  private shouldIgnoreClick(event: MouseEvent): boolean {
    event.stopPropagation();
    if (!this.suppressNextClick) {
      return false;
    }
    this.suppressNextClick = false;
    return true;
  }

  private onStatusMouseEnter = (): void => {
    this.hovered = true;
    this.updateStatus();
  };

  private onStatusMouseLeave = (): void => {
    this.hovered = false;
    this.updateStatus();
  };

  private onStatusPointerDown = (event: PointerEvent): void => {
    if (!this.statusBar || (event.button !== 0 && event.button !== undefined)) {
      return;
    }
    if (event.target === this.dragHandle) {
      this.hovered = false;
      this.updateStatus();
    }
    this.dragCleanup?.();
    const statusBar = this.statusBar;
    const startX = event.clientX;
    const startY = event.clientY;
    const rect = statusBar.getBoundingClientRect();
    let dragging = false;

    const onPointerMove = (moveEvent: PointerEvent): void => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!dragging && Math.hypot(dx, dy) >= DRAG_THRESHOLD) {
        dragging = true;
      }
      if (!dragging) {
        return;
      }
      const view = this.page.defaultView;
      const maxLeft = view && view.innerWidth > 0 ? Math.max(0, view.innerWidth - rect.width) : Infinity;
      const maxTop = view && view.innerHeight > 0 ? Math.max(0, view.innerHeight - rect.height) : Infinity;
      const left = Math.min(Math.max(0, rect.left + dx), maxLeft);
      const top = Math.min(Math.max(0, rect.top + dy), maxTop);
      statusBar.style.left = `${left}px`;
      statusBar.style.top = `${top}px`;
      statusBar.style.right = 'auto';
    };

    const cleanup = (): void => {
      this.page.removeEventListener('pointermove', onPointerMove, true);
      this.page.removeEventListener('pointerup', onPointerUp, true);
      this.page.removeEventListener('pointercancel', onPointerUp, true);
      this.dragCleanup = undefined;
    };

    const onPointerUp = (): void => {
      cleanup();
      if (dragging) {
        this.suppressNextClick = true;
      }
    };

    this.dragCleanup = cleanup;
    this.page.addEventListener('pointermove', onPointerMove, true);
    this.page.addEventListener('pointerup', onPointerUp, true);
    this.page.addEventListener('pointercancel', onPointerUp, true);
  };

  private updateHintPositions = (): void => {
    for (const hint of this.hints) {
      if (this.hintMode === 'scroll' && hint.element === this.page.documentElement) {
        hint.badge.style.left = '12px';
        hint.badge.style.top = '12px';
        continue;
      }
      const rect = hint.element.getBoundingClientRect();
      hint.badge.style.left = `${Math.max(0, rect.left)}px`;
      hint.badge.style.top = `${Math.max(0, rect.top)}px`;
    }
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.active) {
      return;
    }
    if (this.host && event.composedPath().includes(this.host)) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (this.hintsVisible) {
        this.hideHints();
      } else {
        this.disable();
      }
      return;
    }
    if (this.isEditable(event.target)) {
      return;
    }
    if (this.isPlainKey(event, '?')) {
      event.preventDefault();
      event.stopPropagation();
      this.toggleInstructions();
      return;
    }
    if (this.hintsVisible) {
      this.onHintKeyDown(event);
      return;
    }
    this.onModeKeyDown(event);
  };

  private onModeKeyDown(event: KeyboardEvent): void {
    if (this.isPlainKey(event, 'f')) {
      event.preventDefault();
      this.showHints();
      return;
    }
    if (this.isPlainKey(event, 'y')) {
      event.preventDefault();
      this.showHints('copy');
      return;
    }
    if (this.isPlainKey(event, 'w')) {
      event.preventDefault();
      event.stopPropagation();
      this.showScrollTargets();
      return;
    }
    if (this.isPlainKey(event, 'u') || this.isPlainKey(event, 'd')) {
      event.preventDefault();
      event.stopPropagation();
      this.scrollHalfPage(event.key.toLowerCase() === 'd');
      return;
    }
    if (this.isPlainKey(event, 'j') || this.isPlainKey(event, 'k')) {
      event.preventDefault();
      event.stopPropagation();
      this.scrollVertically(this.isPlainKey(event, 'j') ? SCROLL_STEP : -SCROLL_STEP);
      return;
    }
    if (this.isPlainKey(event, 'h') || this.isPlainKey(event, 'l')) {
      event.preventDefault();
      event.stopPropagation();
      this.scrollHalfPageHorizontally(event.key.toLowerCase() === 'l');
    }
  }

  private onHintKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (this.hintMode === 'click') {
        this.selectedHint()?.element.click();
      }
      this.hideHints();
      return;
    }
    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.typedLabel += event.key.toLowerCase();
    const hasPossibleHint = this.hints.some(hint => hint.label.startsWith(this.typedLabel));
    if (!hasPossibleHint) {
      this.typedLabel = '';
      this.updateHintOpacities();
      return;
    }
    this.updateHintOpacities();
    const selected = this.selectedHint();
    if (selected) {
      if (this.hintMode === 'scroll') {
        this.scrollTarget = selected.element === this.page.documentElement
          ? null
          : selected.element;
        this.hideHints();
      } else if (this.hintMode === 'click') {
        selected.element.click();
        this.hideHints();
      } else if (this.hintMode === 'copy') {
        const text = this.textToCopy(selected.element);
        if (text) {
          void this.browser.clipboard.writeText(text).catch(() => undefined);
        }
        this.hideHints();
      }
    }
  }

  private updateHintOpacities(): void {
    for (const hint of this.hints) {
      hint.badge.style.opacity = hint.label.startsWith(this.typedLabel) ? '1' : '0.35';
    }
  }

  private selectedHint(): Hint | undefined {
    return this.hints.find(hint => hint.label === this.typedLabel);
  }

  private scrollHalfPage(down: boolean): void {
    const view = this.page.defaultView;
    if (!view) {
      return;
    }
    const target = this.scrollTarget?.isConnected ? this.scrollTarget : null;
    const distance = (target?.clientHeight ?? view.innerHeight) / 2;
    this.scrollVertically(down ? distance : -distance);
  }

  private scrollHalfPageHorizontally(right: boolean): void {
    const view = this.page.defaultView;
    if (!view) {
      return;
    }
    const target = this.scrollTarget?.isConnected ? this.scrollTarget : null;
    const distance = (target?.clientWidth ?? view.innerWidth) / 2;
    this.scrollHorizontally(right ? distance : -distance);
  }

  private scrollVertically(distance: number): void {
    if (this.scrollTarget?.isConnected) {
      this.scrollTarget.scrollBy(0, distance);
      return;
    }
    this.page.defaultView?.scrollBy(0, distance);
  }

  private scrollHorizontally(distance: number): void {
    if (this.scrollTarget?.isConnected) {
      this.scrollTarget.scrollBy(distance, 0);
      return;
    }
    this.page.defaultView?.scrollBy(distance, 0);
  }

  private isPlainKey(event: KeyboardEvent, key: string): boolean {
    return event.key.toLowerCase() === key && !event.ctrlKey && !event.metaKey && !event.altKey;
  }

  private textToCopy(element: HTMLElement): string {
    const view = this.page.defaultView;
    if (view && element instanceof view.HTMLAnchorElement) {
      return element.href;
    }
    return (element.textContent ?? '').trim();
  }

  private isEditable(target: EventTarget | null): boolean {
    if (!(target instanceof this.page.defaultView!.HTMLElement)) {
      return false;
    }
    return target.isContentEditable
      || target.closest('input, textarea, select, [contenteditable="true"]') !== null;
  }

  private isVisible(element: HTMLElement, requireEnabled = true): boolean {
    const rect = element.getBoundingClientRect();
    const style = this.page.defaultView?.getComputedStyle(element);
    return rect.width > 0
      && rect.height > 0
      && style?.visibility !== 'hidden'
      && style?.display !== 'none'
      && (!requireEnabled
        || (!element.hasAttribute('disabled') && element.getAttribute('aria-disabled') !== 'true'));
  }

  private isScrollable(element: HTMLElement): boolean {
    const style = this.page.defaultView?.getComputedStyle(element);
    const scrollableVertically = SCROLLABLE_OVERFLOW.test(style?.overflowY || style?.overflow || '')
      && element.scrollHeight > element.clientHeight;
    const scrollableHorizontally = SCROLLABLE_OVERFLOW.test(style?.overflowX || style?.overflow || '')
      && element.scrollWidth > element.clientWidth;
    return scrollableVertically || scrollableHorizontally;
  }

  private labelFor(index: number, count: number): string {
    const length = Math.max(1, Math.ceil(Math.log(count) / Math.log(HINT_KEYS.length)));
    let label = '';
    for (let position = 0; position < length; position += 1) {
      label = HINT_KEYS[index % HINT_KEYS.length] + label;
      index = Math.floor(index / HINT_KEYS.length);
    }
    return label;
  }

}
