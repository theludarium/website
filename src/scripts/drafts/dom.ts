// Step 0 stub (lane E). The browser glue every drafts page shares: the painter (the one place that writes markup
// into the DOM), acts, fields, live regions, sheets, the clock ticker, the wake lock, copy and share.
// Spec: docs/drafts/PAGES.md sections 7.3, 14 and 15.
import type { HostAct, NewAct, PlayerAct } from '@/lib/drafts/client/acts';
import type { ClockNow } from '@/lib/drafts/client/clock';
import type { Safe } from '@/lib/drafts/client/html';

/** Replaces only changed parts; keeps focus and the caret. */
export function painter(root: HTMLElement): { paint(parts: Record<string, Safe | null>): void } {
  throw new Error('not built yet');
}

/** An unknown `data-act` is ignored. */
export function onAct<A extends PlayerAct | HostAct | NewAct>(root: HTMLElement, handler: (act: A, el: HTMLElement, event: Event) => void, signal: AbortSignal): void {
  throw new Error('not built yet');
}

export function onField(root: HTMLElement, handler: (field: string, value: string) => void, signal: AbortSignal): void {
  throw new Error('not built yet');
}

export function say(text: string): void {
  throw new Error('not built yet');
}

export function alarm(text: string): void {
  throw new Error('not built yet');
}

export function hold(root: HTMLElement, on: boolean, pressed?: HTMLElement | null): void {
  throw new Error('not built yet');
}

export function sheet(root: HTMLElement): { open(): void; close(): void } {
  throw new Error('not built yet');
}

export function ticker(root: HTMLElement, read: (podId: string) => ClockNow | null): { stop(): void } {
  throw new Error('not built yet');
}

export function wake(): { set(on: boolean): Promise<boolean>; readonly on: boolean } {
  throw new Error('not built yet');
}

export function copy(text: string): Promise<boolean> {
  throw new Error('not built yet');
}

export function share(data: { title: string; url: string }): Promise<boolean> {
  throw new Error('not built yet');
}
