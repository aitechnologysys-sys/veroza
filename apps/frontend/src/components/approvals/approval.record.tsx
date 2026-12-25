'use client';

import { FC, useCallback, useState } from 'react';
import useSWR from 'swr';
import copy from 'copy-to-clipboard';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  Approval,
  ApprovalHistory,
} from '@gitroom/frontend/components/approvals/approval.history';
import { previewLink } from '@gitroom/frontend/components/approvals/approval.send';

dayjs.extend(utc);

const useApproval = (postId: string) => {
  const fetch = useFetch();
  const load = useCallback(async (path: string): Promise<Approval | null> => {
    const response = await fetch(path);
    if (!response.ok) {
      throw new Error('Could not load the approval');
    }
    return (await response.json()).approval;
  }, []);
  return useSWR(`/posts/${postId}/approval`, load);
};

export const ApprovalRecord: FC<{ postId: string; onChange: () => void }> = ({
  postId,
  onChange,
}) => {
  const t = useT();
  const fetch = useFetch();
  const toaster = useToaster();
  const { data: approval, error, mutate } = useApproval(postId);
  const [saving, setSaving] = useState(false);

  const markApproved = useCallback(async () => {
    setSaving(true);
    try {
      const response = await fetch(`/posts/${postId}/approval`, {
        method: 'POST',
        body: JSON.stringify({ version: approval?.version }),
      });
      if (!response.ok) {
        const { message } = await response.json().catch(() => ({}));
        throw new Error(message);
      }
      toaster.show(t('approval_marked', 'Marked as approved'), 'success');
    } catch (err) {
      toaster.show(
        (err as Error).message ||
          t('approval_save_failed', 'Could not save this. Try again.'),
        'warning'
      );
    }
    await mutate();
    onChange();
    setSaving(false);
  }, [postId, approval?.version, onChange]);

  if (error) {
    return (
      <div role="alert" className="flex flex-col items-start gap-[16px]">
        {t('approval_load_failed', 'Could not load the approval history.')}
        <Button secondary onClick={() => mutate()}>
          {t('try_again', 'Try again')}
        </Button>
      </div>
    );
  }

  if (approval === undefined) {
    return (
      <div
        role="status"
        aria-label={t('loading', 'Loading...')}
        className="flex flex-col gap-[12px] motion-safe:animate-pulse"
      >
        {['w-[70%]', 'w-full', 'w-full', 'w-[45%]'].map((width, index) => (
          <div
            key={index}
            className={`${width} h-[20px] rounded-[6px] bg-newBgLineColor`}
          />
        ))}
      </div>
    );
  }

  if (!approval) {
    return (
      <p>
        {t('approval_none', 'This post does not need client approval anymore.')}
      </p>
    );
  }

  const passed = !dayjs.utc(approval.publishDate).isAfter(dayjs());
  const canApprove =
    approval.status === 'WAITING' || approval.status === 'CHANGES';
  const explanation =
    approval.status === 'MISSED'
      ? t(
          'approval_record_missed',
          'Your client said yes after its time had passed. Pick a new time on the calendar and it goes out.'
        )
      : approval.status === 'CHANGES'
      ? t(
          'approval_record_changes',
          'The post is on hold. Edit it and send your client the link again.'
        )
      : canApprove && passed
      ? t(
          'approval_record_no_answer',
          'Its time passed without an answer, so it did not go out. Pick a new time on the calendar.'
        )
      : canApprove
      ? t(
          'approval_record_waiting',
          'It goes out at its time once your client approves it.'
        )
      : '';

  return (
    <div className="flex w-full max-w-[520px] flex-col gap-[20px]">
      {!!explanation && (
        <p className="text-[15px] leading-[22px] text-newTextColor/70">
          {explanation}
        </p>
      )}
      <ApprovalHistory history={approval.history} />
      <div className="flex flex-wrap gap-[10px]">
        <Button
          onClick={() => {
            copy(previewLink(postId));
            toaster.show(
              t('link_copied_to_clipboard', 'Link copied to clipboard'),
              'success'
            );
          }}
        >
          {t('approval_copy_link', 'Copy the client link')}
        </Button>
        {canApprove && (
          <Button secondary loading={saving} onClick={markApproved}>
            {t('approval_mark', 'Mark as approved')}
          </Button>
        )}
      </div>
      {canApprove && (
        <p className="text-[14px] leading-[20px] text-newTextColor/70">
          {t(
            'approval_mark_hint',
            'Use “Mark as approved” when they said yes somewhere else. The history will show your name.'
          )}
        </p>
      )}
    </div>
  );
};
