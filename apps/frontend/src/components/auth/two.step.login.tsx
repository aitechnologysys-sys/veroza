'use client';

import { FC, FormEvent, useCallback, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  TwoStepInput,
  useTwoStepProblem,
} from '@gitroom/frontend/components/auth/two.step.input';

export const TwoStepLogin: FC<{ challenge: string; onBack: () => void }> = ({
  challenge,
  onBack,
}) => {
  const t = useT();
  const fetch = useFetch();
  const describe = useTwoStepProblem();
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState('');
  const [loading, setLoading] = useState(false);

  // After a right code the server's answer reloads the page, signed in.
  const submit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      setLoading(true);
      setProblem('');
      try {
        const response = await fetch('/auth/login/code', {
          method: 'POST',
          body: JSON.stringify({ challenge, code }),
        });
        if (response.status === 429) {
          setProblem('two_step_too_many');
        } else if (response.status >= 400) {
          setProblem(await response.text());
        }
      } catch {
        setProblem('two_step_failed');
      } finally {
        setLoading(false);
      }
    },
    [challenge, code]
  );

  return (
    <form className="flex-1 flex flex-col gap-[24px]" onSubmit={submit}>
      <h1 className="text-[40px] font-[500] -tracking-[0.8px] text-start">
        {t('two_step_login_title', 'Enter your code')}
      </h1>
      <p className="text-[14px]">
        {t(
          'two_step_login_text',
          'Open your authenticator app and type the 6-digit code. Lost your phone? Use a backup code.'
        )}
      </p>
      <div className="text-textColor">
        <TwoStepInput
          label={t('two_step_code', 'Code')}
          autoComplete="one-time-code"
          value={code}
          onValue={setCode}
          problem={problem && describe(problem)}
        />
      </div>
      <Button
        type="submit"
        className="rounded-[10px] !h-[52px]"
        loading={loading}
      >
        {t('sign_in_1', 'Sign in')}
      </Button>
      <button
        type="button"
        className="text-sm underline hover:font-bold"
        onClick={onBack}
      >
        {t('two_step_back', 'Back to sign in')}
      </button>
    </form>
  );
};
