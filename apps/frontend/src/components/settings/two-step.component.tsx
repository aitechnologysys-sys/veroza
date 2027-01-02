'use client';

import React, { FormEvent, useCallback, useState } from 'react';
import useSWR from 'swr';
import copy from 'copy-to-clipboard';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import {
  TwoStepInput,
  useTwoStepProblem,
} from '@gitroom/frontend/components/auth/two.step.input';

interface TwoStepStatus {
  enabled: boolean;
  backupCodesLeft: number;
}

type Step = 'idle' | 'password' | 'scan' | 'codes' | 'renew' | 'off';

const useTwoStepStatus = (shown: boolean) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return (await fetch('/user/two-step')).json();
  }, []);
  return useSWR<TwoStepStatus>(shown ? 'two-step' : null, load, {
    revalidateOnFocus: false,
  });
};

// The form that had the focus is gone when the backup codes appear.
const focusOnce = (element: HTMLElement | null) => element?.focus();

const TwoStepComponent = () => {
  const t = useT();
  const user = useUser();
  const fetch = useFetch();
  const describe = useTwoStepProblem();
  // Google and the others have their own second step
  const shown = user?.providerName === 'LOCAL' && !user?.impersonate;
  const { data, mutate } = useTwoStepStatus(shown);
  const [step, setStep] = useState<Step>('idle');
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState('');
  const [loading, setLoading] = useState(false);
  const [setup, setSetup] = useState<{ secret: string; qr: string }>();
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [othersStay, setOthersStay] = useState(false);
  const [copied, setCopied] = useState(false);

  const goTo = (next: Step) => {
    setStep(next);
    setTyped('');
    setProblem('');
    setCopied(false);
  };

  const send = async (path: string, body: Record<string, string>) => {
    setLoading(true);
    setProblem('');
    try {
      const response = await fetch(`/user/two-step/${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      const answer = await response.json().catch(() => ({}));
      if (response.status < 400) {
        return answer;
      }
      if (answer.message === 'two_step_expired') {
        // turned off in another tab: show how it is now
        goTo('idle');
        mutate();
        return null;
      }
      setProblem(
        response.status === 429 ? 'two_step_too_many' : String(answer.message)
      );
    } catch {
      setProblem('two_step_failed');
    } finally {
      setLoading(false);
    }
    return null;
  };

  // No new request here: if this login had ended after all, its answer would
  // leave the page and take the codes along.
  const showCodes = (answer: {
    backupCodes: string[];
    othersSignedOut?: boolean;
  }) => {
    setBackupCodes(answer.backupCodes);
    setOthersStay(answer.othersSignedOut === false);
    setSetup(undefined);
    goTo('codes');
    mutate(
      { enabled: true, backupCodesLeft: answer.backupCodes.length },
      { revalidate: false }
    );
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (step === 'password') {
      const answer = await send('start', { password: typed });
      if (answer) {
        setSetup(answer);
        goTo('scan');
      }
    } else if (step === 'scan') {
      const answer = await send('enable', { code: typed });
      if (answer) {
        showCodes(answer);
      }
    } else if (step === 'renew') {
      const answer = await send('backup-codes', { code: typed });
      if (answer) {
        showCodes(answer);
      }
    } else if (await send('disable', { code: typed })) {
      goTo('idle');
      mutate();
    }
  };

  if (!shown || !data) {
    return null;
  }

  const fields = {
    password: {
      label: t('two_step_your_password', 'Your password'),
      type: 'password',
      autoComplete: 'current-password',
    },
    scan: {
      label: t('two_step_enter_code', '6-digit code from the app'),
      autoComplete: 'one-time-code',
      inputMode: 'numeric' as const,
    },
    renew: {
      label: t('two_step_proof', 'Code from the app, or a backup code'),
      autoComplete: 'one-time-code',
    },
    off: {
      label: t('two_step_proof', 'Code from the app, or a backup code'),
      autoComplete: 'one-time-code',
    },
  };

  return (
    <div className="my-[16px] mt-[16px] bg-sixth border-fifth border rounded-[4px] p-[24px] flex flex-col gap-[24px]">
      <div className="mt-[4px]">{t('two_step_title', 'Two-step login')}</div>

      <div className="flex items-center justify-between gap-[24px] mobile:flex-col mobile:items-start">
        <div className="flex flex-col gap-[4px]">
          <div className="text-[14px]">
            {data.enabled
              ? t('two_step_on', 'On')
              : t('two_step_ask', 'Ask for a code after the password')}
          </div>
          <div className="text-[12px] text-textItemBlur">
            {data.enabled
              ? `${t('two_step_codes_left', 'Backup codes left')}: ${data.backupCodesLeft}`
              : t(
                  'two_step_off_text',
                  'The code comes from an app on your phone. A stolen password alone is then not enough.'
                )}
          </div>
          {!data.enabled && (
            <div className="text-[12px] text-textItemBlur">
              {t(
                'two_step_signs_out',
                'Turning it on signs out your other devices.'
              )}
            </div>
          )}
        </div>
        {step === 'idle' &&
          (data.enabled ? (
            <div className="flex gap-[8px]">
              <Button secondary={true} onClick={() => goTo('renew')}>
                {t('two_step_new_codes', 'New backup codes')}
              </Button>
              <Button className="!bg-red-800" onClick={() => goTo('off')}>
                {t('two_step_turn_off', 'Turn off')}
              </Button>
            </div>
          ) : (
            <Button onClick={() => goTo('password')}>
              {t('two_step_turn_on', 'Turn on')}
            </Button>
          ))}
      </div>

      {step === 'scan' && setup && (
        <div className="flex gap-[24px] items-center mobile:flex-col mobile:items-start">
          <img
            src={setup.qr}
            width={180}
            height={180}
            alt={t('two_step_qr', 'QR code for your authenticator app')}
            className="rounded-[8px] shrink-0"
          />
          <div className="flex flex-col gap-[12px] text-[14px] min-w-0">
            <div>
              {t(
                'two_step_scan',
                'Scan this code with an authenticator app, such as Google Authenticator. Or type this key by hand:'
              )}
            </div>
            <code className="select-all">
              {setup.secret.match(/.{4}/g)!.join(' ')}
            </code>
          </div>
        </div>
      )}

      {step !== 'idle' && step !== 'codes' && (
        <form
          key={step}
          onSubmit={submit}
          className="flex flex-col gap-[12px] max-w-[360px] mobile:max-w-none"
        >
          <TwoStepInput
            {...fields[step]}
            value={typed}
            onValue={setTyped}
            problem={problem && describe(problem)}
          />
          <div className="flex gap-[8px]">
            <Button
              type="submit"
              loading={loading}
              className={step === 'off' ? '!bg-red-800' : ''}
            >
              {step === 'off'
                ? t('two_step_turn_off', 'Turn off')
                : t('continue', 'Continue')}
            </Button>
            <Button secondary={true} onClick={() => goTo('idle')}>
              {t('cancel', 'Cancel')}
            </Button>
          </div>
        </form>
      )}

      {step === 'codes' && (
        <div className="flex flex-col gap-[16px]">
          <div
            className="text-[14px] outline-none"
            role="status"
            tabIndex={-1}
            ref={focusOnce}
          >
            {t(
              'two_step_save_codes',
              "Save these backup codes now. Each one works once, if you lose your phone. We can't show them again."
            )}
          </div>
          {othersStay && (
            <div role="alert" className="text-red-400 text-[12px]">
              {t(
                'sign_out_everywhere_failed',
                'Could not sign out everywhere, please try again'
              )}
            </div>
          )}
          <ul className="grid grid-cols-2 mobile:grid-cols-1 gap-x-[32px] gap-y-[8px] w-fit font-mono text-[14px]">
            {backupCodes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
          <div className="flex gap-[8px]">
            <Button
              secondary={true}
              onClick={() => setCopied(copy(backupCodes.join('\n')))}
            >
              {copied ? t('two_step_copied', 'Copied') : t('copy', 'Copy')}
            </Button>
            <Button
              onClick={() => {
                setBackupCodes([]);
                goTo('idle');
              }}
            >
              {t('two_step_codes_saved', 'I have saved them')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};

export default TwoStepComponent;
