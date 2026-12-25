'use client';

import { FC } from 'react';
import { PostApprovalEventType, PostApprovalStatus, State } from '@prisma/client';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { RenderPreviewDateClient } from '@gitroom/frontend/components/preview/render.preview.date.client';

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
        return byTeam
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
          key={event.createdAt + event.type}
          className="flex gap-[8px] border-t border-newTextColor/15 py-[10px] text-[14px] leading-[20px]"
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
