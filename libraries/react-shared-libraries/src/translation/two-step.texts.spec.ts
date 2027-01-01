// Someone who can't read these texts can lock themselves out, so none may be missing.
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const LOCALES = join(__dirname, 'locales');
const COMPONENTS = join(__dirname, '../../../../apps/frontend/src/components');
const SCREENS = ['auth/two.step.input.tsx', 'auth/two.step.login.tsx', 'settings/two-step.component.tsx'];

const read = (language: string): Record<string, string> =>
  JSON.parse(readFileSync(join(LOCALES, language, 'translation.json'), 'utf8'));
const placeholders = (text: string) => (text.match(/{{\w+}}/g) || []).sort();

const english = read('en');
const used = [
  ...new Set(
    SCREENS.flatMap((file) =>
      [...readFileSync(join(COMPONENTS, file), 'utf8').matchAll(/\bt\(\s*'(two_step_\w+)'/g)].map(([, key]) => key)
    )
  ),
].sort();

it.each(readdirSync(LOCALES))('%s has every two-step text and no unused one', (language) => {
  const texts = read(language);

  expect(Object.keys(texts).filter((key) => key.startsWith('two_step_')).sort()).toEqual(used);
  for (const key of used) {
    expect([key, !!texts[key], placeholders(texts[key])]).toEqual([key, true, placeholders(english[key])]);
  }
});
