'use client';

import { useCallback } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  expandPosts,
  expandPostsList,
} from '@gitroom/helpers/utils/posts.list.minify';
import { withDays } from '@gitroom/frontend/components/platform-analytics/render.analytics';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';

const DAYS_AHEAD = 14;

// Keys that start with /posts- are loaded again when Create Post saves
const OPTIONS = { refreshInterval: 5 * 60 * 1000 };

const read = async (response: Response) => {
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }
  return response.json();
};

export const useTodayPosts = (customer: string) => {
  const fetch = useFetch();
  const day = newDayjs().format('YYYY-MM-DD');

  const load = useCallback(async () => {
    const params = new URLSearchParams({
      customer,
      startDate: newDayjs(day).startOf('isoWeek').utc().format(),
      endDate: newDayjs(day).add(DAYS_AHEAD, 'day').endOf('day').utc().format(),
    });
    return expandPosts(await read(await fetch(`/posts?${params}`))).posts;
  }, [customer, day]);

  return useSWR(`/posts-today-${day}-${customer}`, load, OPTIONS);
};

export const useNeedsClient = (customer: string) => {
  const fetch = useFetch();

  const load = useCallback(async () => {
    const posts: any[] = [];
    // The oldest come first, so the next waiting post can be on a later page
    for (let page = 0, more = true; more; page++) {
      const params = new URLSearchParams({
        customer,
        state: 'needs-client',
        limit: '100',
        page: String(page),
      });
      const list = expandPostsList(
        await read(await fetch(`/posts/list?${params}`))
      );
      posts.push(...list.posts);
      more = !!list.hasMore;
    }
    return posts;
  }, [customer]);

  return useSWR(`/posts-needs-client-${customer}`, load, OPTIONS);
};

export const useChannelNumbers = (id?: string) => {
  const fetch = useFetch();

  const load = useCallback(
    // the Analytics page keeps its numbers under the same key
    async () => withDays(await read(await fetch(`/analytics/${id}?date=30`))),
    [id]
  );

  return useSWR(id ? `/analytics-${id}-30` : null, load, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
  });
};
