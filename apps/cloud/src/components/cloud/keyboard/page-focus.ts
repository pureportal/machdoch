const typingTargets =
  "input:not([type=checkbox],[type=radio],[type=button]),textarea,select,[contenteditable=true]";
const overlays = "[role=dialog],[role=alertdialog],[role=menu]";
const listItems = "[data-list-item]";
const rows = "li,tr,article";

export const contentId = "cloud-content";

export function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && !!target.closest(typingTargets);
}

export function overlayOpen(): boolean {
  return !!document.querySelector(overlays);
}

function content(): HTMLElement | null {
  return document.getElementById(contentId);
}

function visible(element: HTMLElement): boolean {
  return element.checkVisibility();
}

export function focusContent(): void {
  content()?.focus({ preventScroll: true });
}

function rowOf(item: HTMLElement): Element {
  return item.closest(rows) ?? item;
}

function listItemsInOrder(): HTMLElement[] {
  return [
    ...(content()?.querySelectorAll<HTMLElement>(listItems) ?? []),
  ].filter(visible);
}

function focusedIndex(items: HTMLElement[]): number {
  return items.findIndex((item) =>
    rowOf(item).contains(document.activeElement),
  );
}

function activeIndex(items: HTMLElement[]): number {
  const focused = focusedIndex(items);
  return focused === -1
    ? items.findIndex((item) => rowOf(item).matches(":hover"))
    : focused;
}

export function activeListItem(): HTMLElement | null {
  const items = listItemsInOrder();
  return items[activeIndex(items)] ?? null;
}

export function moveInList(step: 1 | -1, fromAnywhere: boolean): boolean {
  const items = listItemsInOrder();
  if (!fromAnywhere && focusedIndex(items) === -1) return false;
  const index = activeIndex(items);
  const next = items[index === -1 ? 0 : index + step];
  if (!next) return items.length > 0;
  next.focus({ preventScroll: true });
  rowOf(next).scrollIntoView({ block: "nearest" });
  return true;
}

export function moveWithin(event: {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  currentTarget: HTMLElement;
  preventDefault: () => void;
}): void {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (!step) return;
  const targets = [
    ...event.currentTarget.querySelectorAll<HTMLElement>("a,button"),
  ].filter(visible);
  const index = targets.indexOf(document.activeElement as HTMLElement);
  event.preventDefault();
  targets[index === -1 && step === -1 ? 0 : index + step]?.focus();
}

export function openTab(index: number): boolean {
  const groups = [
    ...(content()?.querySelectorAll<HTMLElement>("[data-number-tabs]") ?? []),
  ].filter(visible);
  const tab = groups
    .at(-1)
    ?.querySelectorAll<HTMLElement>("a,button")
    .item(index);
  if (!tab) return false;
  if (tab.role === "tab") tab.focus();
  else tab.click();
  return true;
}

export function focusSearch(): boolean {
  const field = [
    ...document.querySelectorAll<HTMLInputElement>("[data-page-search]"),
  ].find(visible);
  if (!field) return false;
  field.focus();
  field.select();
  return true;
}

export function createOnPage(): boolean {
  const button = document.querySelector<HTMLElement>("[data-create]");
  if (!button?.matches(":enabled,a")) return false;
  if (button.ariaHasPopup === "menu")
    button.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  else button.click();
  return true;
}

function propertyTrigger(property: string): HTMLElement | null {
  const selector = `[data-property="${property}"]`;
  const item = activeListItem();
  return (
    document.querySelector<HTMLElement>(`[data-bulk-bar] ${selector}`) ??
    (item && rowOf(item).querySelector<HTMLElement>(selector)) ??
    document.querySelector<HTMLElement>(`[data-issue-properties] ${selector}`)
  );
}

export function hasProperty(property: string): boolean {
  return propertyTrigger(property) !== null;
}

export function openProperty(property: string): boolean {
  const trigger = propertyTrigger(property);
  if (!trigger) return false;
  trigger.click();
  return true;
}
