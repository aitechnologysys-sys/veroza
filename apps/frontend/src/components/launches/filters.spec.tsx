/**
 * @jest-environment @happy-dom/jest-environment
 */
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const mockCalendar: any = {};
const mockPass = ({ children }: any) => children;
const mockCustomer = ({ onChange, list }: any) =>
  jest.requireActual('react').createElement('button', { onClick: () => onChange('c2') }, list ? 'client in sheet' : 'client');

jest.mock('@gitroom/frontend/components/launches/calendar.context', () => ({ useCalendar: () => mockCalendar }));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/frontend/components/layout/set.timezone', () => {
  const dayjs = jest.requireActual('dayjs');
  dayjs.extend(jest.requireActual('dayjs/plugin/isoWeek'));
  return { newDayjs: (date?: string) => dayjs(date || '2026-12-27') };
});
jest.mock('@gitroom/frontend/components/new-layout/header.slot', () => ({ HeaderSlot: mockPass }));
jest.mock('@gitroom/frontend/components/launches/helpers/isuscitizen.utils', () => ({ isUSCitizen: () => false }));
jest.mock('@gitroom/frontend/components/launches/select.customer', () => ({ SelectCustomer: mockCustomer }));
jest.mock('@gitroom/frontend/components/launches/select.channels', () => ({ SelectChannels: (): any => null }));
jest.mock('@gitroom/frontend/components/ui/icons', () => ({ FilterIcon: (): any => null }));
jest.mock('@gitroom/frontend/components/ui/bottom.sheet.component', () => ({
  BottomSheet: ({ children, onClose, button }: any) => {
    const { createElement: el } = jest.requireActual('react');
    return el('div', null, children, el('button', { onClick: onClose }, 'close'), el('button', { onClick: button.onClick }, button.label));
  },
}));

import { Filters } from '@gitroom/frontend/components/launches/filters';

const show = (state: any = {}) => {
  Object.assign(mockCalendar, {
    display: 'week',
    startDate: '2026-12-21',
    endDate: '2026-12-27',
    customer: 'c1',
    integrations: [{ id: '1' }, { id: '2' }],
    selectedChannels: null,
    listState: 'all',
    listPage: 0,
    listTotalPages: 1,
    setFilters: jest.fn(),
    setListState: jest.fn(),
    setListPage: jest.fn(),
    ...state,
  });
  return render(createElement(Filters, null, createElement('i', null, 'more controls')));
};
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const range = () => {
  const [{ startDate, endDate, display, customer }] = mockCalendar.setFilters.mock.calls[0];
  return [display, startDate, endDate, customer];
};

const LIST = { display: 'list', startDate: '2026-12-27', endDate: '2026-12-27' };

describe('Calendar controls', () => {
  afterEach(cleanup);

  it.each([
    ['Day', ['day', '2026-12-27', '2026-12-27', 'c1']],
    ['Month', ['month', '2026-12-01', '2026-12-31', 'c1']],
    ['List', ['list', '2026-12-27', '2026-12-27', 'c1']],
  ])('%s switches the view and keeps the client', (name, expected) => {
    show();
    press(name);

    expect(range()).toEqual(expected);
  });

  it('Week comes back from another view', () => {
    show({ display: 'month', startDate: '2026-12-01', endDate: '2026-12-31' });
    press('Week');

    expect(range()).toEqual(['week', '2026-12-21', '2026-12-27', 'c1']);
  });

  it.each([
    ['Day', { display: 'day', startDate: '2026-12-27', endDate: '2026-12-27' }],
    ['Week', {}],
    ['Month', { display: 'month', startDate: '2026-12-01', endDate: '2026-12-31' }],
    ['List', LIST],
  ])('%s does nothing when it is already on screen', (name, state) => {
    show(state);
    press(name);

    expect(screen.getByRole('button', { name }).getAttribute('aria-pressed')).toBe('true');
    expect(mockCalendar.setFilters).not.toHaveBeenCalled();
  });

  it.each([
    ['day', '2026-12-10', '2026-12-10', ['2026-12-09', '2026-12-09'], ['2026-12-11', '2026-12-11']],
    ['week', '2026-12-07', '2026-12-13', ['2026-11-30', '2026-12-06'], ['2026-12-14', '2026-12-20']],
    ['month', '2026-12-01', '2026-12-31', ['2026-11-01', '2026-11-30'], ['2027-01-01', '2027-01-31']],
  ])('the arrows move one %s', (display, startDate, endDate, before, after) => {
    show({ display, startDate, endDate });
    press('Previous');
    expect(range()).toEqual([display, ...before, 'c1']);

    cleanup();
    show({ display, startDate, endDate });
    press('Next');
    expect(range()).toEqual([display, ...after, 'c1']);
  });

  it('Today goes back to now, and does nothing when now is on screen', () => {
    show({ startDate: '2026-12-07', endDate: '2026-12-13' });
    press('Today');
    expect(range()).toEqual(['week', '2026-12-21', '2026-12-27', 'c1']);

    cleanup();
    show();
    press('Today');
    expect(mockCalendar.setFilters).not.toHaveBeenCalled();
  });

  it.each([
    [{}, '21 – 27 December 2026'],
    [{ display: 'month', startDate: '2026-12-01', endDate: '2026-12-31' }, 'December 2026'],
    [{ display: 'day', startDate: '2026-12-27', endDate: '2026-12-27' }, 'Sunday, December 27, 2026'],
    [LIST, 'All posts'],
  ])('says which dates are on screen: %p', (state, text) => {
    show(state);

    expect(screen.getAllByText(text).length).toBeGreaterThan(0);
  });

  it('the list has its own filter and no date arrows', () => {
    show(LIST);
    expect(screen.queryByRole('button', { name: 'Today' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();

    press('All');
    expect(mockCalendar.setListState).not.toHaveBeenCalled();
    press('Draft');
    expect(mockCalendar.setListState).toHaveBeenCalledWith('draft');
  });

  it('pages through a long list and stops at both ends', () => {
    show({ ...LIST, listTotalPages: 3, listPage: 1 });
    expect(document.body.textContent).toContain('Page 2 of 3');
    press('Next');
    press('Previous');
    expect(mockCalendar.setListPage.mock.calls).toEqual([[2], [0]]);

    cleanup();
    show({ ...LIST, listTotalPages: 3, listPage: 0 });
    expect((screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement).disabled).toBe(true);

    cleanup();
    show({ ...LIST, listTotalPages: 3, listPage: 2 });
    expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('filters by client, once', () => {
    show();
    press('client');
    expect(mockCalendar.setFilters).toHaveBeenCalledWith({
      startDate: '2026-12-21',
      endDate: '2026-12-27',
      display: 'week',
      customer: 'c2',
    });

    cleanup();
    show({ customer: 'c2' });
    press('client');
    expect(mockCalendar.setFilters).not.toHaveBeenCalled();
  });

  it.each(['close', 'Done'])('phones pick clients and channels in a sheet, %s ends it', (end) => {
    show({ selectedChannels: ['1'] });
    press('Select Channels');
    press('client in sheet');
    expect(mockCalendar.setFilters).toHaveBeenCalledTimes(1);

    press(end);
    expect(screen.queryByText('client in sheet')).toBeNull();
  });

  it('one channel needs no filter, and the page can add its own controls', () => {
    show({ integrations: [{ id: '1' }] });

    expect(screen.queryByRole('button', { name: 'Select Channels' })).toBeNull();
    expect(screen.getByText('more controls')).toBeTruthy();
  });
});
