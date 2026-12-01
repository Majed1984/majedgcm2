import { describe, it, expect } from 'vitest';
import { localizedText } from './localizedText';
import { translateTerm } from './i18n';
const translate = (text: string) => translateTerm(text, 'ar');
describe('live bilingual text preservation', () => {
  it('restores pure Arabic translations to the original English without a reload', () => {
    const arabic = localizedText('DRAFT', 'ar', undefined, translate);
    expect(arabic.text).not.toBe('DRAFT');
    expect(localizedText(arabic.text, 'en', arabic.snapshot, translate).text).toBe('DRAFT');
  });
  it('translates a newly rendered status and never reinstates an older status', () => {
    const draft = localizedText('DRAFT', 'ar', undefined, translate);
    const approved = localizedText('APPROVED', 'ar', draft.snapshot, translate);
    expect(approved.text).toBe(translate('APPROVED'));
    expect(localizedText(approved.text, 'en', approved.snapshot, translate).text).toBe('APPROVED');
    expect(localizedText('PAID', 'en', draft.snapshot, translate).text).toBe('PAID');
  });
  it('does not overwrite explicit translated text or updated placeholders from React', () => {
    const snapshot = localizedText('DRAFT', 'ar', undefined, translate).snapshot;
    const nativeArabic = translate('APPROVED');
    expect(localizedText(nativeArabic, 'ar', snapshot, translate)).toEqual({ text: nativeArabic });
    expect(localizedText('Search employees', 'en', snapshot, translate).text).toBe('Search employees');
  });
  it('preserves whitespace and does not cache numeric values', () => {
    const original = '  DRAFT  '; const result = localizedText(original, 'ar', undefined, translate);
    expect(localizedText(result.text, 'en', result.snapshot, translate).text).toBe(original);
    expect(localizedText('350.00', 'ar', undefined, translate)).toEqual({ text: '350.00' });
  });
});
