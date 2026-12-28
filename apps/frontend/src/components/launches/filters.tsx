'use client';

import { useCalendar, ListStateFilter } from '@gitroom/frontend/components/launches/calendar.context';
import clsx from 'clsx';
import dayjs from 'dayjs';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import { FC, ReactNode, useCallback, useState } from 'react';
import { SelectCustomer } from '@gitroom/frontend/components/launches/select.customer';
import { SelectChannels } from '@gitroom/frontend/components/launches/select.channels';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import i18next from 'i18next';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { BottomSheet } from '@gitroom/frontend/components/ui/bottom.sheet.component';
import { FilterIcon } from '@gitroom/frontend/components/ui/icons';
import { HeaderSlot } from '@gitroom/frontend/components/new-layout/header.slot';
import { rangeText } from '@gitroom/frontend/components/launches/calendar.range';
import { isUSCitizen } from '@gitroom/frontend/components/launches/helpers/isuscitizen.utils';

dayjs.extend(localizedFormat);

// Helper function to get start and end dates based on display type
function getDateRange(
  display: 'day' | 'week' | 'month' | 'list',
  referenceDate?: string
) {
  const date = referenceDate ? newDayjs(referenceDate) : newDayjs();

  switch (display) {
    case 'day':
      return {
        startDate: date.format('YYYY-MM-DD'),
        endDate: date.format('YYYY-MM-DD'),
      };
    case 'week':
      return {
        startDate: date.startOf('isoWeek').format('YYYY-MM-DD'),
        endDate: date.endOf('isoWeek').format('YYYY-MM-DD'),
      };
    case 'month':
      return {
        startDate: date.startOf('month').format('YYYY-MM-DD'),
        endDate: date.endOf('month').format('YYYY-MM-DD'),
      };
    case 'list':
      return {
        startDate: date.format('YYYY-MM-DD'),
        endDate: date.format('YYYY-MM-DD'),
      };
  }
}

const Step: FC<{
  label: string;
  onClick: () => void;
  forward?: boolean;
  disabled?: boolean;
}> = ({ label, onClick, forward, disabled }) => (
  <button
    type="button"
    aria-label={label}
    onClick={onClick}
    disabled={disabled}
    className={clsx(
      'w-[40px] h-full flex items-center justify-center rounded-full rtl:rotate-180',
      disabled ? 'opacity-40 cursor-not-allowed' : 'hover:bg-glassCard'
    )}
  >
    <svg width="8" height="12" viewBox="0 0 8 12" fill="none">
      <path
        d={forward ? 'M1.5 11L6.5 6L1.5 1' : 'M6.5 11L1.5 6L6.5 1'}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  </button>
);

// children: more controls of the calendar page for the same row
export const Filters: FC<{ children?: ReactNode }> = ({ children }) => {
  const calendar = useCalendar();
  const t = useT();
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Set dayjs locale based on current language
  const currentLanguage = i18next.resolvedLanguage || 'en';
  dayjs.locale();

  // What the calendar shows now, short is the phone version
  const getDisplayText = (short?: boolean) => {
    const startDate = newDayjs(calendar.startDate);
    const endDate = newDayjs(calendar.endDate);

    switch (calendar.display) {
      case 'day':
        return startDate.format(short ? 'ddd, ll' : 'dddd, LL');
      case 'week':
        return rangeText(startDate, endDate, isUSCitizen(), short);
      case 'month':
        return startDate.format('MMMM YYYY');
      default:
        return t('all_posts', 'All posts');
    }
  };

  const setToday = useCallback(() => {
    const today = newDayjs();
    const currentRange = getDateRange(
      calendar.display as 'day' | 'week' | 'month'
    );

    // Check if we're already showing today's range
    if (
      calendar.startDate === currentRange.startDate &&
      calendar.endDate === currentRange.endDate
    ) {
      return; // No need to set the same range
    }

    calendar.setFilters({
      startDate: currentRange.startDate,
      endDate: currentRange.endDate,
      display: calendar.display as 'day' | 'week' | 'month',
      customer: calendar.customer,
    });
  }, [calendar]);

  const setDay = useCallback(() => {
    // If already in day view and showing today, don't change
    if (calendar.display === 'day') {
      const todayRange = getDateRange('day');
      if (calendar.startDate === todayRange.startDate) {
        return;
      }
    }

    const range = getDateRange('day');
    calendar.setFilters({
      startDate: range.startDate,
      endDate: range.endDate,
      display: 'day',
      customer: calendar.customer,
    });
  }, [calendar]);

  const setWeek = useCallback(() => {
    // If already in week view and showing current week, don't change
    if (calendar.display === 'week') {
      const currentWeekRange = getDateRange('week');
      if (calendar.startDate === currentWeekRange.startDate) {
        return;
      }
    }

    const range = getDateRange('week');
    calendar.setFilters({
      startDate: range.startDate,
      endDate: range.endDate,
      display: 'week',
      customer: calendar.customer,
    });
  }, [calendar]);

  const setMonth = useCallback(() => {
    // If already in month view and showing current month, don't change
    if (calendar.display === 'month') {
      const currentMonthRange = getDateRange('month');
      if (calendar.startDate === currentMonthRange.startDate) {
        return;
      }
    }

    const range = getDateRange('month');
    calendar.setFilters({
      startDate: range.startDate,
      endDate: range.endDate,
      display: 'month',
      customer: calendar.customer,
    });
  }, [calendar]);

  const setList = useCallback(() => {
    if (calendar.display === 'list') {
      return;
    }

    const range = getDateRange('list');
    calendar.setFilters({
      startDate: range.startDate,
      endDate: range.endDate,
      display: 'list',
      customer: calendar.customer,
    });
  }, [calendar]);

  const setCustomer = useCallback(
    (customer: string) => {
      if (calendar.customer === customer) {
        return; // No need to set the same customer
      }
      calendar.setFilters({
        startDate: calendar.startDate,
        endDate: calendar.endDate,
        display: calendar.display as 'day' | 'week' | 'month',
        customer: customer,
      });
    },
    [calendar]
  );

  const next = useCallback(() => {
    const currentStart = newDayjs(calendar.startDate);
    let nextStart: dayjs.Dayjs;

    switch (calendar.display) {
      case 'day':
        nextStart = currentStart.add(1, 'day');
        break;
      case 'week':
        nextStart = currentStart.add(1, 'week');
        break;
      case 'month':
        nextStart = currentStart.add(1, 'month');
        break;
      default:
        nextStart = currentStart.add(1, 'week');
    }

    const range = getDateRange(
      calendar.display as 'day' | 'week' | 'month',
      nextStart.format('YYYY-MM-DD')
    );
    calendar.setFilters({
      startDate: range.startDate,
      endDate: range.endDate,
      display: calendar.display as 'day' | 'week' | 'month',
      customer: calendar.customer,
    });
  }, [calendar]);

  const previous = useCallback(() => {
    const currentStart = newDayjs(calendar.startDate);
    let prevStart: dayjs.Dayjs;

    switch (calendar.display) {
      case 'day':
        prevStart = currentStart.subtract(1, 'day');
        break;
      case 'week':
        prevStart = currentStart.subtract(1, 'week');
        break;
      case 'month':
        prevStart = currentStart.subtract(1, 'month');
        break;
      default:
        prevStart = currentStart.subtract(1, 'week');
    }

    const range = getDateRange(
      calendar.display as 'day' | 'week' | 'month',
      prevStart.format('YYYY-MM-DD')
    );
    calendar.setFilters({
      startDate: range.startDate,
      endDate: range.endDate,
      display: calendar.display as 'day' | 'week' | 'month',
      customer: calendar.customer,
    });
  }, [calendar]);

  const isListView = calendar.display === 'list';

  const setListStateFilter = useCallback(
    (next: ListStateFilter) => () => {
      if (calendar.listState === next) return;
      calendar.setListState(next);
    },
    [calendar]
  );

  const listStateOptions: { value: ListStateFilter; label: string }[] = [
    { value: 'all', label: t('all', 'All') },
    { value: 'scheduled', label: t('scheduled', 'Scheduled') },
    { value: 'draft', label: t('draft', 'Draft') },
    { value: 'published', label: t('published', 'Published') },
  ];

  const previousPage = useCallback(() => {
    if (calendar.listPage > 0) {
      calendar.setListPage(calendar.listPage - 1);
    }
  }, [calendar]);

  const nextPage = useCallback(() => {
    if (calendar.listPage < calendar.listTotalPages - 1) {
      calendar.setListPage(calendar.listPage + 1);
    }
  }, [calendar]);

  const views = [
    { value: 'day', label: t('day', 'Day'), show: setDay },
    { value: 'week', label: t('week', 'Week'), show: setWeek },
    { value: 'month', label: t('month', 'Month'), show: setMonth },
    { value: 'list', label: t('list', 'List'), show: setList },
  ];

  return (
    <>
      <HeaderSlot name="sub">
        <span className="mobile:hidden">{getDisplayText()}</span>
        <span className="hidden mobile:inline">{getDisplayText(true)}</span>
      </HeaderSlot>
      <HeaderSlot name="tools">
        <div className="flex items-center gap-[8px] select-none mobile:flex-wrap mobile:w-full">
          {isListView ? (
            calendar.listTotalPages > 1 && (
              <div className="glass-control mobile:order-3">
                <Step
                  label={t('previous', 'Previous')}
                  onClick={previousPage}
                  disabled={calendar.listPage === 0}
                />
                <div className="px-[4px] text-[14px] whitespace-nowrap">
                  {t('page', 'Page')} {calendar.listPage + 1} {t('of', 'of')}{' '}
                  {calendar.listTotalPages}
                </div>
                <Step
                  forward={true}
                  label={t('next', 'Next')}
                  onClick={nextPage}
                  disabled={calendar.listPage >= calendar.listTotalPages - 1}
                />
              </div>
            )
          ) : (
            <div className="glass-control mobile:order-3">
              <Step label={t('previous', 'Previous')} onClick={previous} />
              <button
                type="button"
                onClick={setToday}
                className="h-full px-[4px] text-[14px]"
              >
                {t('today', 'Today')}
              </button>
              <Step
                forward={true}
                label={t('next', 'Next')}
                onClick={next}
              />
            </div>
          )}
          <div className="glass-segments mobile:order-1 mobile:flex-1">
            {views.map((view) => (
              <button
                key={view.value}
                type="button"
                onClick={view.show}
                aria-pressed={calendar.display === view.value}
                className="mobile:flex-1 mobile:!px-[6px]"
              >
                {view.label}
              </button>
            ))}
          </div>
          {/* phones get a single filter button that opens the filters sheet */}
          <div className="contents mobile:hidden">
            <SelectCustomer
              customer={calendar.customer as string}
              onChange={(customer: string) => setCustomer(customer)}
              integrations={calendar.integrations}
            />
            <SelectChannels />
          </div>
          {calendar.integrations.length > 1 && (
            <button
              type="button"
              aria-label={t('select_channels', 'Select Channels')}
              onClick={() => setFiltersOpen(true)}
              className={clsx(
                'glass-round !hidden mobile:!flex mobile:order-2 relative',
                calendar.selectedChannels && '!border-btnPrimary'
              )}
            >
              <FilterIcon />
              {calendar.selectedChannels && (
                <div className="absolute top-[10px] end-[10px] w-[6px] h-[6px] rounded-full bg-btnPrimary" />
              )}
            </button>
          )}
          {children}
        </div>
      </HeaderSlot>
      {isListView && (
        <div className="flex p-[16px] pb-0 mobile:p-[12px] mobile:pb-0">
          <div className="glass-segments mobile:w-full">
            {listStateOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={setListStateFilter(option.value)}
                aria-pressed={calendar.listState === option.value}
                className="mobile:flex-1 mobile:!px-[6px]"
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {filtersOpen && (
        <BottomSheet
          title={t('select_channels', 'Select Channels')}
          onClose={() => setFiltersOpen(false)}
          button={{
            label: t('done', 'Done'),
            onClick: () => setFiltersOpen(false),
          }}
        >
          <SelectCustomer
            list={true}
            customer={calendar.customer as string}
            onChange={(customer: string) => setCustomer(customer)}
            integrations={calendar.integrations}
          />
          <SelectChannels list={true} />
        </BottomSheet>
      )}
    </>
  );
};
