'use client';

import { FC, FormEvent, ReactNode, useState } from 'react';
import clsx from 'clsx';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export interface Invite {
  code: string;
  name: string;
  /** 0 when the customer gets the founding price instead. */
  percent: number;
}

export type InviteProblem =
  | 'unknown'
  | 'off'
  | 'own'
  | 'returning'
  | 'try_again';

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('');

const LINK =
  'min-h-[40px] text-[14px] font-[600] underline underline-offset-4 hover:text-accentText';

const useProblemText = () => {
  const t = useT();
  return (problem: InviteProblem, code: string) =>
    ({
      unknown: t(
        'billing_invite_unknown',
        "We don't know the code {{code}}. Check the spelling. Your price hasn't changed.",
        { code, interpolation: { escapeValue: false } }
      ),
      off: t(
        'billing_invite_off',
        '{{code}} is no longer active. You can still subscribe at the price shown.',
        { code }
      ),
      own: t(
        'billing_invite_own',
        'This is your own code. It works for your followers, not for your account.'
      ),
      returning: t(
        'billing_invite_returning',
        'Codes are for a first subscription. Your price stays the same.'
      ),
      try_again: t(
        'billing_invite_try_again',
        "We couldn't check the code. Your price hasn't changed. Try again."
      ),
    }[problem]);
};

const InviteForm: FC<{
  code: string;
  problem?: InviteProblem;
  checking: boolean;
  onSubmit: (code: string) => void;
  onCancel: () => void;
}> = ({ code, problem, checking, onSubmit, onCancel }) => {
  const t = useT();
  const problemText = useProblemText();
  const [value, setValue] = useState(code);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (value.trim()) {
      onSubmit(value);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="mb-[24px] rounded-[16px] border border-newTextColor/15 px-[22px] py-[18px]"
    >
      <div className="flex items-center justify-between gap-[12px]">
        <h2 className="font-serif text-[22px] font-[500]">
          {t('billing_invite_who', 'Who sent you?')}
        </h2>
        <button type="button" onClick={onCancel} className={LINK}>
          {t('billing_invite_no_code', "I don't have a code")}
        </button>
      </div>
      <label
        htmlFor="invite-code"
        className="mb-[6px] mt-[8px] block text-[13px] font-[500]"
      >
        {t('billing_invite_label', 'Creator code')}
      </label>
      <div className="flex gap-[8px]">
        <input
          id="invite-code"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          maxLength={20}
          autoFocus={!problem}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          disabled={checking}
          aria-invalid={!!problem}
          aria-describedby={problem ? 'invite-problem' : undefined}
          className={clsx(
            'h-[44px] min-w-0 flex-1 rounded-[8px] border bg-newBgColorInner px-[14px] font-mono text-[15px] uppercase outline-none focus:border-btnPrimary focus:ring-1 focus:ring-btnPrimary',
            problem ? 'border-accentText' : 'border-newTextColor/40'
          )}
        />
        <button
          type="submit"
          disabled={checking || !value.trim()}
          className="h-[44px] shrink-0 rounded-[8px] border border-newTextColor/40 px-[18px] text-[14px] font-[600] transition-colors hover:bg-boxHover disabled:opacity-60"
        >
          {checking
            ? t('billing_invite_checking', 'Checking...')
            : t('billing_invite_add', 'Add code')}
        </button>
      </div>
      {problem && (
        <p
          id="invite-problem"
          role="alert"
          className="mt-[8px] text-[13px] font-[500] text-accentText"
        >
          {problemText(problem, code)}
        </p>
      )}
    </form>
  );
};

const CodeDiscount: FC<{
  percent: number;
  yearly: boolean;
  seatsTaken: boolean;
}> = ({ percent, yearly, seatsTaken }) => {
  const t = useT();
  return (
    <div className="flex items-center gap-[20px] border-t border-cardAccentBorder bg-accentSoft px-[22px] py-[18px] [@media(max-width:700px)]:flex-col [@media(max-width:700px)]:items-start [@media(max-width:700px)]:gap-[10px]">
      <div className="w-[104px] shrink-0 font-serif text-[44px] font-[500] leading-none tabular-nums text-accentText [@media(max-width:700px)]:w-auto">
        {percent}%
      </div>
      <div className="flex-1 text-[14px] leading-[1.5]">
        <strong className="font-[600]">
          {t(
            'billing_invite_discount',
            '{{percent}}% off for your first 12 months.',
            { percent }
          )}
        </strong>{' '}
        {seatsTaken
          ? t(
              'billing_invite_seat_taken',
              'The last founding seat was just taken, so your code applies instead. Nothing was charged.'
            )
          : yearly
          ? t(
              'billing_invite_yearly',
              'Taken off your first yearly bill. After that you pay the regular price.'
            )
          : t(
              'billing_invite_monthly',
              'Taken off every monthly bill. After that you pay the regular price.'
            )}
      </div>
    </div>
  );
};

/** Who invited this customer and what it gives them (design B, "The invitation"). */
export const InvitationCard: FC<{
  code: string;
  onCode: (code: string) => void;
  loading: boolean;
  invite?: Invite;
  problem?: InviteProblem;
  yearly: boolean;
  seatsTaken: boolean;
  /** The founding offer, when this customer gets it. */
  founding?: ReactNode;
}> = ({
  code,
  onCode,
  loading,
  invite,
  problem,
  yearly,
  seatsTaken,
  founding,
}) => {
  const t = useT();
  const [open, setOpen] = useState(false);
  // Accepted, so the next plan switch shows the card and not the form.
  if (invite && open) {
    setOpen(false);
  }

  if (loading && !open && !invite) {
    return null;
  }

  if (invite) {
    return (
      <section
        aria-label={t('billing_invite_region', 'Your invitation')}
        className="mb-[24px] overflow-hidden rounded-[16px] border border-cardAccentBorder"
      >
        <div className="flex items-center gap-[16px] px-[22px] py-[18px] mobile:items-start">
          <div
            aria-hidden
            className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full bg-newTextColor text-[15px] font-[600] uppercase text-newBgColorInner"
          >
            {initials(invite.name)}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-balance break-words font-serif text-[22px] font-[500] leading-[1.25] mobile:text-[20px]">
              {t('billing_invite_by', '{{name}} invited you', {
                name: invite.name,
                interpolation: { escapeValue: false },
              })}
            </h2>
            <p className="mt-[2px] text-[13px] text-newTextColor/70">
              {founding
                ? t(
                    'billing_invite_founding',
                    'Code {{code}} is on your order, and you get the founding price.',
                    { code: invite.code }
                  )
                : t(
                    'billing_invite_on_order',
                    'Code {{code}} is on your order.',
                    { code: invite.code }
                  )}
            </p>
          </div>
          <button
            type="button"
            className={LINK}
            onClick={() => {
              setOpen(false);
              onCode('');
            }}
          >
            {t('billing_invite_remove', 'Remove')}
          </button>
        </div>
        {founding || (
          <CodeDiscount
            percent={invite.percent}
            yearly={yearly}
            seatsTaken={seatsTaken}
          />
        )}
      </section>
    );
  }

  return (
    <>
      {founding}
      {open || problem ? (
        <InviteForm
          key={problem}
          code={code}
          problem={loading ? undefined : problem}
          checking={loading}
          onSubmit={(next) => {
            setOpen(true);
            onCode(next);
          }}
          onCancel={() => {
            setOpen(false);
            onCode('');
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={clsx(LINK, '-mt-[12px] mb-[16px] self-start')}
        >
          {t('billing_invite_ask', 'Did a creator send you? Add their code')}
        </button>
      )}
    </>
  );
};
