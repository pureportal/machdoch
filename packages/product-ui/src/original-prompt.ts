export function getOriginalPromptContent(
  visibleContent: string,
  originalContent: string | undefined,
): string | null {
  const original = originalContent?.trim();
  return original && original !== visibleContent.trim() ? original : null;
}
