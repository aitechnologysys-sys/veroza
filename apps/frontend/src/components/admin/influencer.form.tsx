'use client';

import React, { FC, FormEvent, InputHTMLAttributes, useState } from 'react';
import clsx from 'clsx';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/react/form/button';
import { useFoundingSeats } from '@gitroom/frontend/components/billing/use.founding.checkout';

export interface InfluencerSummary {
  id: string;
  name: string;
  code: string;
  percent: number;
  firstRewardAt: number;
  rewardEvery: number;
  active: boolean;
  trial: number;
  waiting: number;
  counted: number;
  freeMonths: number;
  freeMonthsWaiting: number;
  yearLimitReached: boolean;
  toNextFreeMonth: number;
}

type SaveResult =
  | { saved: true; id: string }
  | {
      saved: false;
      reason: string;
      takenBy?: string;
      freeMonths?: number;
      workspaces?: { id: string; name: string }[];
    };

const FIELD =
  'h-[44px] w-full rounded-[8px] border border-newTextColor/40 bg-newBgColorInner px-[12px] text-[14px] outline-none focus:border-btnPrimary focus:ring-1 focus:ring-btnPrimary [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none';

const Field: FC<
  {
    label: string;
    hint?: string;
    problem?: string;
  } & InputHTMLAttributes<HTMLInputElement>
> = ({ label, hint, problem, ...input }) => (
  <label className="flex flex-1 flex-col gap-[6px] text-[14px] font-[500]">
    {label}
    <input
      {...input}
      aria-invalid={!!problem}
      className={clsx(
        FIELD,
        problem && '!border-accentText',
        input.readOnly && 'opacity-70'
      )}
    />
    {problem ? (
      <span role="alert" className="text-[13px] text-accentText">
        {problem}
      </span>
    ) : (
      <span className="text-[13px] font-[400] text-newTextColor/70">
        {hint}
      </span>
    )}
  </label>
);

// The field a problem belongs to; the others show above the buttons.
const PROBLEM_FIELD: Record<string, 'email' | 'code'> = {
  code_taken: 'code',
  invalid_code: 'code',
  no_account: 'email',
  already_influencer: 'email',
};

const problemText = (
  result: Extract<SaveResult, { saved: false }>,
  form: { email: string; code: string }
) => {
  switch (result.reason) {
    case 'code_taken':
      return `${form.code.toUpperCase()} already belongs to ${
        result.takenBy
      }. Pick another code.`;
    case 'no_account':
      return `${form.email} doesn't own a Postaryx workspace. Ask them to sign up first, then add them.`;
    case 'already_influencer':
      return `${form.email} already has a code.`;
    case 'invalid_code':
      return 'Use 3 to 20 letters and numbers for the code.';
    case 'not_found':
      return 'This influencer no longer exists. Reload the page.';
    default:
      return "We couldn't save this. Check the fields and try again.";
  }
};

export const InfluencerForm: FC<{
  influencer?: InfluencerSummary;
  close: () => void;
  onSaved: (id: string) => void;
}> = ({ influencer, close, onSaved }) => {
  const fetch = useFetch();
  const { data: seats } = useFoundingSeats(true);
  const [form, setForm] = useState({
    email: '',
    code: influencer?.code ?? '',
    name: influencer?.name ?? '',
    percent: String(influencer?.percent ?? 10),
    firstRewardAt: String(influencer?.firstRewardAt ?? 5),
    rewardEvery: String(influencer?.rewardEvery ?? 10),
    active: influencer?.active ?? true,
    organizationId: '',
  });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<{
    text: string;
    field?: 'email' | 'code';
  } | null>(null);
  const [workspaces, setWorkspaces] = useState<{ id: string; name: string }[]>(
    []
  );
  const [freeMonthsDue, setFreeMonthsDue] = useState(0);

  const bindInput = (name: Exclude<keyof typeof form, 'active'>) => ({
    name,
    value: form[name],
    problem: problem?.field === name ? problem.text : undefined,
    onChange: (event: { target: { value: string } }) => {
      const { value } = event.target;
      setForm((current) => ({
        ...current,
        [name]: value,
        // Another email means other workspaces.
        ...(name === 'email' ? { organizationId: '' } : {}),
      }));
      setProblem(null);
      setFreeMonthsDue(0);
      if (name === 'email') setWorkspaces([]);
    },
  });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const fields = event.currentTarget as HTMLFormElement;
    setSaving(true);
    setProblem(null);
    const settings = {
      name: form.name,
      percent: Number(form.percent),
      firstRewardAt: Number(form.firstRewardAt),
      rewardEvery: Number(form.rewardEvery),
    };
    const { email, code, organizationId, active } = form;
    try {
      const res = await fetch(
        influencer
          ? `/admin/influencers/${influencer.id}`
          : '/admin/influencers',
        {
          method: influencer ? 'PUT' : 'POST',
          body: JSON.stringify(
            influencer
              ? { ...settings, active, confirmed: freeMonthsDue > 0 }
              : {
                  ...settings,
                  email,
                  code,
                  ...(organizationId ? { organizationId } : {}),
                }
          ),
        }
      );
      if (!res.ok) {
        throw new Error(String(res.status));
      }
      const result: SaveResult = await res.json();
      if (result.saved === true) {
        onSaved(result.id);
        close();
        return;
      }
      if (result.reason === 'choose_workspace') {
        setWorkspaces(result.workspaces!);
      } else if (result.reason === 'confirm_free_months') {
        setFreeMonthsDue(result.freeMonths!);
      } else {
        const field = PROBLEM_FIELD[result.reason];
        setProblem({ text: problemText(result, form), field });
        if (field) {
          fields.querySelector<HTMLInputElement>(`[name=${field}]`)?.focus();
        }
      }
    } catch {
      setProblem({
        text: "We couldn't save this. Check the fields and try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  const foundingPercent =
    seats?.state === 'open' ? seats.percents?.MONTHLY : undefined;
  const belowFounding =
    !!foundingPercent && Number(form.percent) > foundingPercent;

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-[20px] text-newTextColor"
    >
      {!influencer && (
        <Field
          label="Account email"
          type="email"
          required
          autoFocus
          hint="The email they use for Postaryx. Their free months go to this account."
          {...bindInput('email')}
        />
      )}
      {!!workspaces.length && (
        <label className="flex flex-col gap-[6px] text-[14px] font-[500]">
          This person owns several workspaces. Which one gets the free months?
          <select
            required
            className={FIELD}
            value={form.organizationId}
            onChange={bindInput('organizationId').onChange}
          >
            <option value="">Choose a workspace</option>
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <Field
        label="Name"
        required
        maxLength={60}
        hint="Customers see this at checkout, so make sure the influencer agrees."
        {...bindInput('name')}
      />
      <div className="flex items-start gap-[16px] mobile:flex-col mobile:items-stretch">
        <Field
          label="Code"
          required
          readOnly={!!influencer}
          pattern="[A-Za-z0-9]{3,20}"
          title="3 to 20 letters and numbers"
          hint={influencer ? "Can't be changed." : "Can't be changed later."}
          {...bindInput('code')}
        />
        <Field
          label="Discount %"
          type="number"
          required
          min={1}
          max={90}
          hint="For the first 12 months."
          {...bindInput('percent')}
        />
      </div>
      {belowFounding && (
        <div
          role="status"
          className="text-balance rounded-[8px] bg-warnSoft px-[12px] py-[10px] text-[14px] text-warnText"
        >
          While founding seats are open, monthly customers get {foundingPercent}
          %, not {form.percent}%.
        </div>
      )}
      <div className="flex items-start gap-[16px]">
        <Field
          label="First free month at"
          type="number"
          required
          min={1}
          max={1000}
          hint="paying customers"
          {...bindInput('firstRewardAt')}
        />
        <Field
          label="Then one every"
          type="number"
          required
          min={1}
          max={1000}
          hint="paying customers"
          {...bindInput('rewardEvery')}
        />
      </div>
      {influencer && (
        <label className="flex min-h-[40px] items-start gap-[10px] text-[14px]">
          <input
            type="checkbox"
            className="mt-[3px] h-[16px] w-[16px] accent-btnPrimary"
            checked={form.active}
            onChange={(event) => {
              const { checked } = event.target;
              setForm((current) => ({ ...current, active: checked }));
            }}
          />
          <span>
            <span className="font-[500]">New customers can use this code</span>
            <span className="block text-[13px] text-newTextColor/70">
              Switching it off keeps the customers and free months they already
              have.
            </span>
          </span>
        </label>
      )}
      {freeMonthsDue > 0 && (
        <div
          role="alert"
          className="rounded-[8px] bg-warnSoft px-[12px] py-[10px] text-[14px] text-warnText"
        >
          With these numbers {influencer!.name} earns {freeMonthsDue} more free{' '}
          {freeMonthsDue === 1 ? 'month' : 'months'} right away. That can&apos;t
          be undone.
        </div>
      )}
      {problem && !problem.field && (
        <div role="alert" className="text-[14px] text-accentText">
          {problem.text}
        </div>
      )}
      <div className="mt-[8px] flex justify-end gap-[12px]">
        <Button secondary onClick={close}>
          Cancel
        </Button>
        <Button type="submit" loading={saving}>
          {freeMonthsDue > 0
            ? 'Save and give them'
            : influencer
            ? 'Save changes'
            : 'Add influencer'}
        </Button>
      </div>
    </form>
  );
};
