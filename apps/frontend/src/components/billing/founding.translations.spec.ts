// The app shows the English translation file's text, not the fallback written
// in the component, so copy changes for the founding offer must land there.
import en from '../../../../../libraries/react-shared-libraries/src/translation/locales/en/translation.json';

describe('founding offer copy', () => {
  it("warns admins that cancelling a coupon ends a founding discount", () => {
    expect((en as Record<string, string>).cancel_coupon_confirm).toContain(
      'If it is a founding discount, they lose it for good.'
    );
  });
});
