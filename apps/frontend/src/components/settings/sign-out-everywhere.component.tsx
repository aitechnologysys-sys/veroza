'use client';

import React, { useCallback, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';
import { Button } from '@gitroom/react/form/button';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { setCookie } from '@gitroom/frontend/components/layout/layout.context';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

const SignOutEverywhereComponent = () => {
  const t = useT();
  const fetch = useFetch();
  const toaster = useToaster();
  const { isSecured } = useVariables();
  const [loading, setLoading] = useState(false);

  const signOut = useCallback(async () => {
    if (
      !(await deleteDialog(
        t(
          'sign_out_everywhere_confirm',
          'You will need to sign in again on every phone and computer, this one too.'
        ),
        t('sign_out_everywhere_yes', 'Yes, sign out everywhere')
      ))
    ) {
      return;
    }

    setLoading(true);
    const response = await fetch('/user/logout-everywhere', {
      method: 'POST',
    }).catch((): null => null);
    if (!response?.ok) {
      setLoading(false);
      toaster.show(
        t(
          'sign_out_everywhere_failed',
          'Could not sign out everywhere, please try again'
        ),
        'warning'
      );
      return;
    }

    if (!isSecured) {
      setCookie('auth', '', -10);
    }
    window.location.href = '/';
  }, [isSecured]);

  return (
    <div className="my-[16px] mt-[16px] bg-sixth border-fifth border rounded-[4px] p-[24px] flex flex-col gap-[24px]">
      <div className="mt-[4px]">{t('your_logins', 'Your logins')}</div>
      <div className="flex items-center justify-between gap-[24px] mobile:flex-col mobile:items-start">
        <div className="flex flex-col">
          <div className="text-[14px]">
            {t(
              'sign_out_everywhere_title',
              'Sign out on all phones and computers'
            )}
          </div>
          <div className="text-[12px] text-textItemBlur">
            {t(
              'sign_out_everywhere_description',
              'Use it if you lost a device. Scheduled posts still go out. API keys and connected apps keep working. If someone knows your password, reset it instead.'
            )}
          </div>
        </div>
        <Button className="shrink-0" loading={loading} onClick={signOut}>
          {t('sign_out_everywhere', 'Sign out everywhere')}
        </Button>
      </div>
    </div>
  );
};

export default SignOutEverywhereComponent;
