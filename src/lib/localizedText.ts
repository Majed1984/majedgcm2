export interface TranslationSnapshot { original: string; translated: string }
/** Restore only text we translated; never overwrite a newer value rendered by React. */
export function localizedText(current: string, language: 'en' | 'ar', previous: TranslationSnapshot | undefined, translate: (text: string) => string): { text: string; snapshot?: TranslationSnapshot } {
  if (language === 'en') return { text: previous && current === previous.translated ? previous.original : current };
  if (!current.trim()) return { text: current };
  if (previous && current === previous.translated) return { text: current, snapshot: previous };
  const trimmed = current.trim();
  if (/^[0-9\s.,:%()\-+/\\#@$*=<>|&_`~^'"]+$/.test(trimmed) || (/[\u0600-\u06FF]/.test(trimmed) && !/[a-zA-Z]/.test(trimmed))) return { text: current };
  const result = translate(trimmed);
  if (!result || result === trimmed) return { text: current };
  const translated = (current.match(/^\s*/)?.[0] || '') + result + (current.match(/\s*$/)?.[0] || '');
  return { text: translated, snapshot: { original: current, translated } };
}
