// Pulls in jsdom, an ESM package Jest can't load.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
import { PostApprovalStatus, State } from '@prisma/client';
import {
  contentFingerprint,
  planSave,
  shownSettings,
} from '@gitroom/nestjs-libraries/database/prisma/posts/post.approval.rules';

const NOW = new Date('2027-01-08T10:00:00Z');
const LATER = new Date('2027-01-08T17:00:00Z');
const EARLIER = new Date('2027-01-08T09:00:00Z');

describe('contentFingerprint', () => {
  const base = [
    { content: '<p>Fresh bread</p><p>From 7</p>', image: [{ id: 'm1', path: '/a.png' }] },
  ];
  const fingerprint = contentFingerprint(base, { title: 'Bread' });

  it('stays the same when only paths, wrappers or other settings change', () => {
    expect(
      contentFingerprint(
        [{ content: '<p>Fresh bread</p><p>From 7</p>\n', image: [{ id: 'm1', path: '/b.png' }] }],
        { title: 'Bread', privacy: 'public', __type: 'youtube' }
      )
    ).toBe(fingerprint);
    expect(contentFingerprint([{ content: 'Hi' }], undefined)).toBe(
      contentFingerprint([{ content: '<p>Hi</p>', image: [] }], {})
    );
  });

  it.each([
    ['text', [{ ...base[0], content: '<p>Fresh bread</p><p>From 8</p>' }], { title: 'Bread' }],
    ['line breaks', [{ ...base[0], content: '<p>Fresh breadFrom 7</p>' }], { title: 'Bread' }],
    ['media', [{ ...base[0], image: [{ id: 'm2' }] }], { title: 'Bread' }],
    ['a new thread part', [...base, { content: 'More' }], { title: 'Bread' }],
    ['the title', base, { title: 'Rolls' }],
    ['the subtitle', base, { title: 'Bread', subtitle: 'Daily' }],
  ])('changes with %s', (_name, parts, settings) => {
    expect(contentFingerprint(parts, settings)).not.toBe(fingerprint);
  });

  it('changes when a link points somewhere else', () => {
    const link = (href: string) => [{ content: `<p><a href="${href}">Order</a></p>` }];

    expect(contentFingerprint(link('https://a.example'), {})).not.toBe(
      contentFingerprint(link('https://b.example'), {})
    );
  });

  it('includes the title and link of each community', () => {
    expect(
      shownSettings({
        subreddit: [{ value: { title: 'Hello', url: 'https://a.example' } }],
      })
    ).toEqual(['Hello', 'https://a.example']);
  });
});

describe('settings a reader sees', () => {
  it.each([
    'title',
    'subtitle',
    'article_title',
    'subject',
    'url',
    'link',
    'callToActionUrl',
    'eventTitle',
    'offerCouponCode',
    'offerRedeemUrl',
    'offerTerms',
  ])('changing %s asks again and shows on the client page', (key) => {
    const parts = [{ content: 'Hello' }];

    expect(contentFingerprint(parts, { [key]: 'new' })).not.toBe(
      contentFingerprint(parts, { [key]: 'old' })
    );
    expect(shownSettings({ [key]: 'new' })).toEqual(['new']);
  });
});

describe('planSave', () => {
  const plan = (input: {
    type: 'draft' | 'schedule' | 'now' | 'update';
    needsApproval?: boolean;
    status?: PostApprovalStatus;
    edited?: boolean;
    current?: { state: State; publishDate: Date };
    date?: Date;
    repeats?: boolean;
  }) =>
    planSave({
      repeats: input.repeats,
      type: input.type,
      needsApproval: input.needsApproval,
      approval: input.status ? { status: input.status, fingerprint: 'same' } : null,
      current: input.current,
      fingerprint: input.edited ? 'new' : 'same',
      date: input.date || LATER,
      now: NOW,
    });

  it('leaves posts without approval exactly as they were', () => {
    for (const type of ['draft', 'schedule', 'now', 'update'] as const) {
      expect(plan({ type })).toEqual({ saveAs: type });
      expect(plan({ type, status: 'OFF' })).toEqual({ saveAs: type });
    }
  });

  it('a repeating post cannot wait for a client, other repeats are left alone', () => {
    for (const type of ['draft', 'schedule'] as const) {
      expect(() => plan({ type, repeats: true, needsApproval: true })).toThrow('repeating post');
      expect(() => plan({ type, repeats: true, status: 'APPROVED' })).toThrow('repeating post');
      expect(plan({ type, repeats: true })).toEqual({ saveAs: type });
    }
  });

  it('scheduling with the switch on saves a draft and asks the client', () => {
    expect(plan({ type: 'schedule', needsApproval: true })).toEqual({
      saveAs: 'draft',
      ask: 'WAITING',
    });
  });

  it('a draft with the switch on is not sent to the client yet', () => {
    expect(plan({ type: 'draft', needsApproval: true })).toEqual({
      saveAs: 'draft',
      ask: 'NOT_ASKED',
    });
  });

  it.each(['schedule', 'draft', 'update'] as const)(
    'an edit after approval asks again (%s)',
    (type) => {
      expect(
        plan({
          type,
          status: 'APPROVED',
          edited: true,
          current: { state: 'QUEUE', publishDate: LATER },
        })
      ).toEqual({ saveAs: 'draft', ask: 'WAITING' });
    }
  );

  it('asks again after a save that was cut short', () => {
    expect(plan({ type: 'draft', status: 'SAVING' })).toEqual({
      saveAs: 'draft',
      ask: 'WAITING',
    });
  });

  it('saving unchanged content keeps the approval', () => {
    expect(plan({ type: 'schedule', status: 'APPROVED' })).toEqual({
      saveAs: 'schedule',
      status: 'APPROVED',
    });
    expect(
      plan({
        type: 'update',
        status: 'APPROVED',
        current: { state: 'QUEUE', publishDate: LATER },
      })
    ).toEqual({ saveAs: 'update' });
  });

  it('saving a waiting post next to another channel leaves its state alone', () => {
    expect(
      plan({
        type: 'draft',
        status: 'WAITING',
        current: { state: 'DRAFT', publishDate: LATER },
      })
    ).toEqual({ saveAs: 'update' });
  });

  it('a waiting post that gets a new id is created as a draft, never as scheduled', () => {
    for (const type of ['draft', 'schedule', 'update'] as const) {
      expect(plan({ type, status: 'WAITING', current: null }).saveAs).toBe('draft');
    }
  });

  it('an approved post that gets a new id is not put on the schedule by an update', () => {
    for (const status of ['APPROVED', 'MISSED'] as const) {
      expect(plan({ type: 'update', status, current: null })).toEqual({ saveAs: 'draft' });
    }
  });

  it('sending an unchanged post again puts it back to waiting', () => {
    for (const status of ['NOT_ASKED', 'CHANGES'] as const) {
      expect(plan({ type: 'schedule', status })).toEqual({
        saveAs: 'draft',
        status: 'WAITING',
      });
    }
  });

  it('a post approved too late is scheduled once it has a new time', () => {
    expect(plan({ type: 'schedule', status: 'MISSED' })).toEqual({
      saveAs: 'schedule',
      status: 'APPROVED',
    });
  });

  it.each(['APPROVED', 'MISSED'] as const)(
    'an %s post cannot be scheduled in the past',
    (status) => {
      expect(() => plan({ type: 'schedule', status, date: EARLIER })).toThrow(
        'Pick a new time'
      );
    }
  );

  it('post now is refused while the switch is on', () => {
    expect(() => plan({ type: 'now', needsApproval: true })).toThrow(
      'needs client approval'
    );
    expect(() => plan({ type: 'now', status: 'WAITING' })).toThrow(
      'needs client approval'
    );
  });

  it('turning the switch off lets the post go through', () => {
    expect(
      plan({ type: 'schedule', needsApproval: false, status: 'WAITING' })
    ).toEqual({ saveAs: 'schedule', turnOff: true });
  });

  it('sending an unchanged draft again leaves its state to an approval that arrives meanwhile', () => {
    for (const status of ['NOT_ASKED', 'WAITING', 'CHANGES'] as const) {
      expect(
        plan({
          type: 'schedule',
          status,
          current: { state: 'DRAFT', publishDate: LATER },
        })
      ).toEqual({ saveAs: 'update', status: 'WAITING' });
    }
  });

  it('an overdue post that may still go out cannot get text nobody approved', () => {
    const current = { state: 'QUEUE' as State, publishDate: EARLIER };

    expect(() =>
      plan({ type: 'update', status: 'APPROVED', edited: true, current })
    ).toThrow('Pick a new time');
  });

  it.each([
    ['published', { state: 'PUBLISHED' as State, publishDate: EARLIER }, true],
    ['overdue', { state: 'QUEUE' as State, publishDate: EARLIER }, false],
  ])('updating a %s post never changes its state', (_name, current, edited) => {
    expect(
      plan({ type: 'update', status: 'APPROVED', edited, current })
    ).toEqual({ saveAs: 'update' });
    expect(plan({ type: 'update', needsApproval: true, current })).toEqual({
      saveAs: 'update',
    });
  });
});
