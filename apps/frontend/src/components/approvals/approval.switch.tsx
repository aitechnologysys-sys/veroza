'use client';

import { FC } from 'react';
import clsx from 'clsx';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { LockIcon } from '@gitroom/frontend/components/ui/icons';

export const ApprovalSwitch: FC<{
  value: boolean;
  onChange: (value: boolean) => void;
  // A plain row, for the settings sheet on phones
  row?: boolean;
}> = ({ value, onChange, row }) => {
  const t = useT();
  const user = useUser();
  const toaster = useToaster();
  // After a downgrade it can still be switched off
  const locked = !value && !user?.tier?.client_approvals;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      data-tooltip-id="tooltip"
      data-tooltip-content={t(
        'approval_switch_tip',
        'It will not go out until your client says yes'
      )}
      onClick={() => {
        if (locked) {
          toaster.show(
            t(
              'approval_switch_locked',
              'Client approval comes with the Team, Pro and Ultimate plans.'
            ),
            'warning'
          );
          return;
        }
        onChange(!value);
      }}
      className={clsx(
        'flex items-center gap-[10px] text-start font-[600] cursor-pointer transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-btnPrimary',
        row
          ? 'min-h-[44px] w-full text-[15px]'
          : 'h-[44px] rounded-[8px] border px-[14px] text-[14px]',
        !row && 'border-newTextColor/15',
        locked && 'text-newTextColor/70'
      )}
    >
      {locked ? (
        <LockIcon size={18} className="shrink-0" />
      ) : (
        <span
          aria-hidden="true"
          className={clsx(
            'flex h-[20px] w-[34px] shrink-0 items-center rounded-full p-[3px] transition-colors',
            value ? 'justify-end bg-btnPrimary' : 'bg-textItemBlur'
          )}
        >
          <span className="h-[14px] w-[14px] rounded-full bg-white" />
        </span>
      )}
      {t('approval_switch', 'Needs client approval')}
    </button>
  );
};
