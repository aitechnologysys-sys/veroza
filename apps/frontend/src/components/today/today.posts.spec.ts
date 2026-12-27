/**
 * @jest-environment @happy-dom/jest-environment
 */
import {
  newDayjs,
  setUserTimezone,
} from '@gitroom/frontend/components/layout/set.timezone';
import {
  postStatus,
  sortToday,
  TodayPost,
} from '@gitroom/frontend/components/today/today.posts';

// The labels compare with the real clock
const NOW = '2027-01-05T10:00:00Z';
const post = (id: string, publishDate: string, state = 'QUEUE', status?: string, more = {}) =>
  ({ id, publishDate, state, approval: status ? { status } : null, ...more } as unknown as TodayPost);
const ids = (posts: TodayPost[]) => posts.map((p) => p.id);
const sort = (posts: TodayPost[], needsClient: TodayPost[] = []) => sortToday(posts, needsClient, newDayjs(NOW));

describe('sorting the posts of Today', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date(NOW) });
    setUserTimezone('Europe/Oslo');
  });
  afterEach(() => {
    jest.useRealTimers();
    setUserTimezone(null);
  });

  it.each([
    ['QUEUE', undefined, 'scheduled'],
    ['QUEUE', 'APPROVED', 'approved'],
    ['DRAFT', undefined, 'draft'],
    ['DRAFT', 'WAITING', 'waiting'],
    ['DRAFT', 'CHANGES', 'changes'],
    ['DRAFT', 'MISSED', 'changes'],
    ['PUBLISHED', 'APPROVED', 'published'],
    ['ERROR', undefined, 'error'],
    ['ERROR', 'APPROVED', 'error'],
    ['ERROR', 'WAITING', 'changes'],
    ['ERROR', 'CHANGES', 'changes'],
    ['DRAFT', 'SAVING', 'changes'],
    ['QUEUE', 'SAVING', 'changes'],
    ['PUBLISHED', 'SAVING', 'published'],
    ['DRAFT', 'NOT_ASKED', 'draft'],
    ['QUEUE', 'OFF', 'scheduled'],
  ])('%s with %s counts as %s', (state, status, expected) => {
    expect(postStatus(post('a', '2027-01-06T09:00:00', state, status))).toBe(expected);
  });

  it('a waiting post moves to the changes once its time has passed', () => {
    const { waiting, changes } = sort(
      [],
      [
        post('later', '2027-01-08T09:00:00', 'DRAFT', 'WAITING'),
        post('soon', '2027-01-06T09:00:00', 'DRAFT', 'WAITING'),
        post('no answer', '2027-01-04T09:00:00', 'DRAFT', 'WAITING'),
        post('missed', '2026-12-20T09:00:00', 'DRAFT', 'MISSED'),
        post('changes', '2027-01-07T09:00:00', 'DRAFT', 'CHANGES'),
      ]
    );

    expect(ids(waiting)).toEqual(['soon', 'later']);
    expect(ids(changes)).toEqual(['missed', 'no answer', 'changes']);
  });

  it('a post the client cannot answer needs the team, whatever its time', () => {
    const stuck = [
      post('refused', '2027-01-05T09:00:00', 'ERROR', 'WAITING'),
      post('failed early', '2027-01-06T09:00:00', 'ERROR', 'CHANGES'),
      post('half saved', '2027-01-07T09:00:00', 'QUEUE', 'SAVING'),
    ];
    const { waiting, changes, today, next } = sort(stuck, stuck);

    expect(ids(changes)).toEqual(['refused', 'failed early', 'half saved']);
    expect([...waiting, ...today, ...next]).toEqual([]);
  });

  it("today is the user's day, drafts do not go out", () => {
    const { today } = sort([
      post('evening', '2027-01-05T22:30:00'),
      post('after midnight in Oslo', '2027-01-05T23:30:00'),
      post('just after midnight today', '2027-01-04T23:30:00', 'PUBLISHED'),
      post('failed', '2027-01-05T08:00:00', 'ERROR'),
      post('draft', '2027-01-05T12:00:00', 'DRAFT'),
    ]);

    expect(ids(today)).toEqual(['just after midnight today', 'failed', 'evening']);
  });

  it('the week runs Monday to Sunday with a status per post', () => {
    const { week } = sort([
      post('a', '2027-01-04T09:00:00', 'PUBLISHED'),
      post('b', '2027-01-05T12:00:00'),
      post('c', '2027-01-05T13:00:00', 'DRAFT'),
      post('next week', '2027-01-11T09:00:00'),
    ]);

    expect(week.map((p) => p.day.format('ddd D'))).toEqual(['Mon 4', 'Tue 5', 'Wed 6', 'Thu 7', 'Fri 8', 'Sat 9', 'Sun 10']);
    expect(week.map((p) => p.statuses)).toEqual([['published'], ['scheduled', 'draft'], [], [], [], [], []]);
    expect(week.findIndex((p) => p.isToday)).toBe(1);
  });

  it('next up starts tomorrow and only has what really goes out', () => {
    const { next } = sort([
      post('waiting', '2027-01-07T09:00:00', 'DRAFT', 'WAITING'),
      post('today', '2027-01-05T12:00:00'),
      post('tomorrow', '2027-01-06T09:00:00'),
      post('draft', '2027-01-06T10:00:00', 'DRAFT'),
      post('changes', '2027-01-06T11:00:00', 'DRAFT', 'CHANGES'),
      post('approved', '2027-01-06T12:00:00', 'QUEUE', 'APPROVED'),
      post('approved draft', '2027-01-06T13:00:00', 'DRAFT', 'APPROVED'),
      post('failed', '2027-01-06T14:00:00', 'ERROR'),
    ]);

    expect(ids(next)).toEqual(['tomorrow', 'approved']);
  });

  it('a repeating post counts on the day of each copy', () => {
    // the server puts the day of the copy in publishDate, the first day in actualDate
    const first = { actualDate: '2026-12-30T09:00:00' };
    const { week, next } = sort([
      post('repeat', '2027-01-06T09:00:00', 'QUEUE', undefined, first),
      post('repeat', '2027-01-13T09:00:00', 'QUEUE', undefined, first),
    ]);

    expect(week[2].statuses).toEqual(['scheduled']);
    expect(ids(next)).toEqual(['repeat', 'repeat']);
  });
});
