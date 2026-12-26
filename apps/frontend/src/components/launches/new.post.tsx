import React, { useCallback, useMemo } from 'react';
import { useSWRConfig } from 'swr';
import { orderBy } from 'lodash';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import { useSets } from '@gitroom/frontend/components/launches/helpers/use.sets';
import { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { SetSelectionModal } from '@gitroom/frontend/components/launches/calendar';
import { AddEditModal } from '@gitroom/frontend/components/new-launch/add.edit.modal';

export const NewPost = () => {
  const fetch = useFetch();
  const modal = useModals();
  const { data: channels, isLoading } = useIntegrationList();
  const { data: sets = [] } = useSets();
  const { mutate } = useSWRConfig();
  const integrations: Integrations[] = useMemo(
    () =>
      orderBy(
        channels,
        ['type', 'disabled', 'identifier'],
        ['desc', 'asc', 'asc']
      ),
    [channels]
  );
  // The button sits in the top bar, outside the page that shows the posts:
  // every list of posts on screen has a key that starts with /posts-
  const reloadPosts = useCallback(() => {
    mutate((key) => typeof key === 'string' && key.startsWith('/posts-'));
  }, [mutate]);
  const t = useT();

  const createAPost = useCallback(async () => {
    const date = (await (await fetch('/posts/find-slot')).json()).date;

    const set: any = !sets.length
      ? undefined
      : await new Promise((resolve) => {
          modal.openModal({
            title: t('select_set', 'Select a Set'),
            closeOnClickOutside: true,
            closeOnEscape: true,
            withCloseButton: false,
            onClose: () => resolve('exit'),
            classNames: {
              modal: 'text-textColor',
            },
            children: (
              <SetSelectionModal
                sets={sets}
                onSelect={(selectedSet) => {
                  resolve(selectedSet);
                  modal.closeAll();
                }}
                onContinueWithoutSet={() => {
                  resolve(undefined);
                  modal.closeAll();
                }}
              />
            ),
          });
        });

    if (set === 'exit') return;

    modal.openModal({
      id: 'add-edit-modal',
      closeOnClickOutside: false,
      removeLayout: true,
      closeOnEscape: false,
      withCloseButton: false,
      askClose: true,
      fullScreen: true,
      classNames: {
        modal: 'w-[100%] max-w-[1400px] text-textColor',
      },
      children: (
        <AddEditModal
          allIntegrations={integrations.map((p) => ({
            ...p,
          }))}
          {...(set?.content ? { set: JSON.parse(set.content) } : {})}
          reopenModal={createAPost}
          mutate={reloadPosts}
          integrations={integrations}
          date={fromUtc(date)}
        />
      ),
      size: '80%',
      title: ``,
    });
  }, [integrations, sets, reloadPosts]);

  if (!isLoading && !integrations.length) {
    return null;
  }

  return (
    <button
      onClick={createAPost}
      disabled={isLoading}
      aria-label={t('create_new_post', 'Create Post')}
      className="shrink-0 text-white h-[44px] ps-[16px] pe-[20px] tablet:p-0 tablet:w-[44px] rounded-full bg-btnPrimary hover:brightness-110 transition flex justify-center items-center gap-[6px]"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="21"
        height="20"
        viewBox="0 0 21 20"
        fill="none"
        className="min-w-[21px] min-h-[20px]"
      >
        <path
          d="M10.5001 4.16699V15.8337M4.66675 10.0003H16.3334"
          stroke="white"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <div className="text-[14px] font-[500] tablet:hidden">
        {t('create_new_post', 'Create Post')}
      </div>
    </button>
  );
};
