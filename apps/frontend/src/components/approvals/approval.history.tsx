'use client';

import { FC } from 'react';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import { PostApprovalEventType, PostApprovalStatus, State } from '@prisma/client';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { RenderPreviewDateClient } from '@gitroom/frontend/components/preview/render.preview.date.client';

dayjs.extend(utc);

export interface ApprovalEvent {
  id: string;
  type: PostApprovalEventType;
  version: number;
  name?: string | null;
  note?: string | null;
  byTeam: boolean;
  createdAt: string;
}

export interface Approval {
  status: PostApprovalStatus;
  version: number;
  state: State;
  publishDate: string;
  history: ApprovalEvent[];
  // The secret part of the client's link
  token?: string | null;
}

// It did not go out, because the client had not said yes by then
export const isHeldBack = ({ status, state }: Pick<Approval, 'status' | 'state'>) =>
  state === 'ERROR' && ['SAVING', 'WAITING', 'CHANGES'].includes(status);

// A post on hold must not say that it goes out
export const useTimeLabel = () => {
  const t = useT();
  return ({
    status,
    state,
    publishDate,
  }: Pick<Approval, 'status' | 'state' | 'publishDate'>) => {
    if (state === 'PUBLISHED') {
      return t('approval_went_out', 'Went out');
    }
    if (state !== 'QUEUE' && !dayjs.utc(publishDate).isAfter(dayjs())) {
      return t('approval_was_due', 'Was due');
    }
    return state === 'QUEUE' || status === 'WAITING'
      ? t('approval_goes_out', 'Goes out')
      : t('approval_planned_for', 'Planned for');
  };
};

const useEventText = () => {
  const t = useT();
  return ({ type, version, name, byTeam }: ApprovalEvent) => {
    const who = {
      name: name || t('approval_someone', 'Someone'),
      version,
      // React escapes it already, twice would show the codes
      interpolation: { escapeValue: false },
    };
    switch (type) {
      case 'ASKED':
        return t('approval_event_version', 'Version {{version}} was made', {
          version,
        });
      case 'APPROVED':
        // The client does not get the names of the team
        return byTeam && !name
          ? t(
              'approval_event_marked_team',
              'The team marked version {{version}} as approved',
              { version }
            )
          : byTeam
          ? t(
              'approval_event_marked',
              '{{name}} marked version {{version}} as approved',
              who
            )
          : t(
              'approval_event_approved',
              '{{name}} approved version {{version}}',
              who
            );
      case 'CHANGES':
        return t(
          'approval_event_changes',
          '{{name}} asked for changes',
          who
        );
      case 'MOVED':
        return t('approval_event_moved', 'The post moved to another time');
      default:
        return t('approval_event_off', 'Client approval was switched off');
    }
  };
};

export const ApprovalHistory: FC<{ history: ApprovalEvent[] }> = ({
  history,
}) => {
  const eventText = useEventText();
  return (
    <ol className="flex flex-col">
      {[...history].reverse().map((event) => (
        <li
          key={event.id}
          className="flex gap-[8px] border-t border-newTextColor/15 py-[10px] text-[14px] leading-[20px] last:pb-0"
        >
          <time
            dateTime={event.createdAt}
            className="w-[116px] shrink-0 text-newTextColor/70 tabular-nums"
          >
            <RenderPreviewDateClient
              date={event.createdAt}
              format="D MMM, h:mm A"
            />
          </time>
          <div className="min-w-0 flex-1 break-words">
            {eventText(event)}
            {!!event.note && (
              <p className="mt-[4px] whitespace-pre-wrap text-newTextColor/70">
                “{event.note}”
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
};
