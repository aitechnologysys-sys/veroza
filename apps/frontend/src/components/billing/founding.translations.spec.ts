// The app shows the English translation file's text, not the fallback written
// in the component, so copy changes for the founding offer must land there.
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import en from '../../../../../libraries/react-shared-libraries/src/translation/locales/en/translation.json';

const LOCALES = join(
  __dirname,
  '../../../../../libraries/react-shared-libraries/src/translation/locales'
);
const english = en as Record<string, string>;
const placeholders = (text = '') => (text.match(/{{\w+}}/g) || []).sort();

// Every t('key', 'English text') in the billing screens.
const fallbacks = Object.fromEntries(
  readdirSync(__dirname)
    .filter((file) => !file.includes('.spec.'))
    .flatMap((file) => [
      ...readFileSync(join(__dirname, file), 'utf8').matchAll(
        /\bt\(\s*'(\w+)',\s*(?:'([^']*)'|"([^"]*)")/g
      ),
    ])
    .map(([, key, single, double]) => [key, single ?? double])
);
const paywallKeys = [
  ...Object.keys(fallbacks).filter((key) => key.startsWith('billing_invite_')),
  'billing_founding_eyebrow',
  'billing_founding_label',
  'billing_trial_cancel',
];

describe('founding offer copy', () => {
  it("warns admins that cancelling a coupon ends a founding discount", () => {
    expect((en as Record<string, string>).cancel_coupon_confirm).toContain(
      'If it is a founding discount, they lose it for good.'
    );
  });
});

describe('paywall copy for influencer codes', () => {
  it('has the same English text in the file as in the code', () => {
    const used = new Set(
      readFileSync(join(__dirname, 'invitation.card.tsx'), 'utf8').match(
        /billing_invite_\w+/g
      )
    );
    expect(used.size).toBeGreaterThan(15);
    for (const key of [...used, ...paywallKeys]) {
      expect([key, english[key]]).toEqual([key, fallbacks[key]]);
      expect(english[key]).toBeTruthy();
    }
  });

  it.each(readdirSync(LOCALES))(
    '%s has every text, with the same placeholders',
    (language) => {
      const texts: Record<string, string> = JSON.parse(
        readFileSync(join(LOCALES, language, 'translation.json'), 'utf8')
      );
      for (const key of paywallKeys) {
        expect([key, !!texts[key]?.trim()]).toEqual([key, true]);
        expect([key, placeholders(texts[key])]).toEqual([
          key,
          placeholders(english[key]),
        ]);
      }
    }
  );
});
