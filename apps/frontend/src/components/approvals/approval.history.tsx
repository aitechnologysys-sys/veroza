'use client';

import { FC } from 'react';
import { PostApprovalEventType, PostApprovalStatus, State } from '@prisma/client';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';

export interface ApprovalEvent {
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
}

const useEventText = () => {
  const t = useT();
  return ({ type, version, name, byTeam }: ApprovalEvent) => {
    const who = name || t('approval_someone', 'Someone');
    switch (type) {
      case 'ASKED':
        return t('approval_event_version', 'Version {{version}} was made', {
          version,
        });
      case 'APPROVED':
        return byTeam
          ? t(
              'approval_event_marked',
              '{{name}} marked version {{version}} as approved',
              { name: who, version }
            )
          : t(
              'approval_event_approved',
              '{{name}} approved version {{version}}',
              { name: who, version }
            );
      case 'CHANGES':
        return t('approval_event_changes', '{{name}} asked for changes', {
          name: who,
        });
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
          key={event.createdAt + event.type}
          className="flex gap-[12px] border-t border-newBorder py-[10px] text-[14px] leading-[20px]"
        >
          <time
            dateTime={event.createdAt}
            suppressHydrationWarning
            className="w-[92px] shrink-0 text-textItemBlur tabular-nums"
          >
            {fromUtc(event.createdAt).format('D MMM, HH:mm')}
          </time>
          <div className="min-w-0 flex-1 break-words">
            {eventText(event)}
            {!!event.note && (
              <p className="mt-[4px] whitespace-pre-wrap text-textItemBlur">
                “{event.note}”
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
};
