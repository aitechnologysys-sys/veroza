import dayjs from 'dayjs';
import { rangeText } from '@gitroom/frontend/components/launches/calendar.range';

const text = (start: string, end: string, monthFirst: boolean, short?: boolean) =>
  rangeText(dayjs(start), dayjs(end), monthFirst, short);

describe('rangeText', () => {
  it.each([
    ['2027-01-04', '2027-01-10', false, false, '4 – 10 January 2027'],
    ['2027-01-04', '2027-01-10', true, false, 'January 4 – 10, 2027'],
    ['2026-12-28', '2027-01-03', false, false, '28 December – 3 January 2027'],
    ['2026-12-28', '2027-01-03', true, false, 'December 28 – January 3, 2027'],
    ['2027-01-04', '2027-01-10', false, true, '4 – 10 Jan'],
    ['2026-12-28', '2027-01-03', true, true, 'Dec 28 – Jan 3'],
  ])('%s to %s, month first %s, short %s', (start, end, monthFirst, short, expected) => {
    expect(text(start, end, monthFirst, short)).toBe(expected);
  });
});
