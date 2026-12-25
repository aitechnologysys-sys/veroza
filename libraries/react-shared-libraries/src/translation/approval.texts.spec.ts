// A client reads these texts in their own language, so none may be missing.
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const LOCALES = join(__dirname, 'locales');
const APPROVALS = join(__dirname, '../../../../apps/frontend/src/components/approvals');

const read = (language: string): Record<string, string> =>
  JSON.parse(readFileSync(join(LOCALES, language, 'translation.json'), 'utf8'));
const placeholders = (text: string) => (text.match(/{{\w+}}/g) || []).sort();

const english = read('en');
const keys = Object.keys(english).filter((key) => key.startsWith('approval_'));

describe('client approval texts', () => {
  it('English has every text the approval screens use', () => {
    const used = readdirSync(APPROVALS)
      .filter((file) => !file.includes('.spec.'))
      .flatMap((file) => readFileSync(join(APPROVALS, file), 'utf8').match(/'approval_\w+'/g) || [])
      .map((key) => key.slice(1, -1));

    expect(used.length).toBeGreaterThan(50);
    expect(used.filter((key) => !english[key])).toEqual([]);
  });

  it.each(readdirSync(LOCALES))('%s has them all, with the same placeholders', (language) => {
    const texts = read(language);

    for (const key of keys) {
      expect([key, placeholders(texts[key] || 'missing {{text}}')]).toEqual([key, placeholders(english[key])]);
    }
  });
});
