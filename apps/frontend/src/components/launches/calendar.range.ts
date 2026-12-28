import dayjs from 'dayjs';

// "4 – 10 January 2027", or month first for the US
export const rangeText = (
  start: dayjs.Dayjs,
  end: dayjs.Dayjs,
  monthFirst: boolean,
  short?: boolean
) => {
  const month = short ? 'MMM' : 'MMMM';
  const sameMonth = start.isSame(end, 'month');
  const year = short ? '' : end.format(monthFirst ? ', YYYY' : ' YYYY');

  if (monthFirst) {
    const last = sameMonth ? end.format('D') : end.format(`${month} D`);
    return `${start.format(`${month} D`)} – ${last}${year}`;
  }
  const first = sameMonth ? start.format('D') : start.format(`D ${month}`);
  return `${first} – ${end.format(`D ${month}`)}${year}`;
};
