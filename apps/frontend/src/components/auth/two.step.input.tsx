'use client';

import { FC, InputHTMLAttributes, useId } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Input } from '@gitroom/react/form/input';

export const useTwoStepProblem = () => {
  const t = useT();
  return (problem: string) =>
    ({
      two_step_wrong_code: t(
        'two_step_wrong_code',
        'That code is not right, or was already used. Wait for the next one and try again.'
      ),
      two_step_wrong_password: t(
        'two_step_wrong_password',
        'That password is not right.'
      ),
      two_step_wrong_proof: t(
        'two_step_wrong_proof',
        'That password or code is not right.'
      ),
      two_step_too_many: t(
        'two_step_too_many',
        'Too many tries. Wait an hour, then try again.'
      ),
      two_step_expired: t(
        'two_step_expired',
        'This took too long. Sign in again.'
      ),
    })[problem] ||
    t('two_step_failed', 'Something went wrong. Try again.');
};

export const TwoStepInput: FC<
  Pick<
    InputHTMLAttributes<HTMLInputElement>,
    'type' | 'autoComplete' | 'inputMode'
  > & {
    label: string;
    value: string;
    problem?: string;
    onValue: (value: string) => void;
  }
> = ({ label, value, problem, onValue, ...props }) => {
  const id = useId();
  return (
    <div>
      <Input
        {...props}
        label={label}
        name="two-step"
        aria-label={label}
        aria-invalid={!!problem}
        aria-describedby={id}
        disableForm={true}
        removeError={true}
        autoFocus={true}
        required={true}
        value={value}
        onChange={(event) => onValue(event.target.value)}
      />
      <div
        id={id}
        role="alert"
        className="text-red-400 text-[12px] mt-[6px] min-h-[18px]"
      >
        {problem}
      </div>
    </div>
  );
};
