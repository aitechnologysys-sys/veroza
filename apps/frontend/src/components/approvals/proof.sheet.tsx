'use client';

import {
  FC,
  FormEvent,
  ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
} from 'react';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  Approval,
  ApprovalHistory,
  isHeldBack,
  useTimeLabel,
} from '@gitroom/frontend/components/approvals/approval.history';
import {
  loadRecaptchaToken,
  REVIEWER_NAME_KEY,
} from '@gitroom/frontend/components/preview/comments.components';
import { RenderPreviewDateClient } from '@gitroom/frontend/components/preview/render.preview.date.client';

dayjs.extend(utc);

type Decision = 'approve' | 'changes';

const FIELD =
  'w-full rounded-[8px] border border-newTextColor/15 bg-newBgColorInner px-[14px] text-[16px] text-newTextColor outline-none focus-visible:border-btnPrimary focus-visible:ring-1 focus-visible:ring-btnPrimary';

const Row: FC<{ label: string; children: ReactNode }> = ({
  label,
  children,
}) => (
  <div className="flex gap-[12px] border-t border-newTextColor/15 py-[10px] text-[15px] leading-[21px]">
    <dt className="w-[92px] shrink-0 text-newTextColor/70">{label}</dt>
    <dd className="min-w-0 flex-1 break-words font-[500]">{children}</dd>
  </div>
);

const PANEL =
  'rounded-[12px] border border-newTextColor/15 bg-newBgColorInner p-[20px]';

const CropMarks = () => (
  <div aria-hidden="true" className="text-newTextColor/70">
    {[
      'top-[6px] start-[6px] border-t border-s',
      'top-[6px] end-[6px] border-t border-e',
      'bottom-[6px] start-[6px] border-b border-s',
      'bottom-[6px] end-[6px] border-b border-e',
    ].map((corner) => (
      <span
        key={corner}
        className={clsx(
          'absolute h-[10px] w-[10px] border-current lg:h-[14px] lg:w-[14px]',
          corner
        )}
      />
    ))}
  </div>
);

const Stamp: FC<{ onHold?: boolean; name?: string | null; date: string }> = ({
  onHold,
  name,
  date,
}) => {
  const t = useT();
  return (
    // Over the edge of the post, but only over its padding
    <div
      className={clsx(
        'relative z-[5] -mt-[24px] me-[8px] ms-auto w-fit max-w-full -rotate-[5deg] rounded-[10px] border-[3px] border-current bg-newBgColorInner px-[18px] py-[10px] motion-safe:animate-fadeIn',
        onHold ? 'text-warnText' : 'text-okText'
      )}
    >
      <div className="font-serif text-[30px] font-[600] leading-[34px]">
        {onHold
          ? t('approval_stamp_changes', 'Changes asked')
          : t('approval_stamp', 'Approved')}
      </div>
      <div className="break-words text-[14px] font-[500] leading-[20px]">
        {!!name && <div>{name}</div>}
        <RenderPreviewDateClient date={date} format="D MMM YYYY, h:mm A" />
      </div>
    </div>
  );
};

const DecisionForm: FC<{
  previewId: string;
  token?: string | null;
  version: number;
  only?: Decision;
  onDecided: () => void;
  onOutdated: () => void;
  onBack?: () => void;
  refreshing: boolean;
}> = ({
  previewId,
  token,
  version,
  only,
  onDecided,
  onOutdated,
  onBack,
  refreshing,
}) => {
  const t = useT();
  const fetch = useFetch();
  const { recaptchaSiteKey } = useVariables();
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState(only === 'changes');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  // The state is one render behind, and Enter also works on a busy form
  const inFlight = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  // Not in the initial value: the server has no localStorage
  useEffect(() => {
    setName(localStorage.getItem(REVIEWER_NAME_KEY) || '');
  }, []);

  useEffect(() => {
    if (asking) {
      noteRef.current?.focus();
    }
  }, [asking]);

  const decide = useCallback(
    async (decision: Decision) => {
      if (inFlight.current || refreshing) {
        return;
      }
      setError('');
      if (decision === 'changes' && !note.trim()) {
        setError(t('approval_note_missing', 'Write what should change first.'));
        noteRef.current?.focus();
        return;
      }
      if (!name.trim()) {
        setError(
          t('approval_name_missing', 'Add your name so they know who answered.')
        );
        nameRef.current?.focus();
        return;
      }

      const failed = t(
        'approval_failed',
        'Your answer did not go through and nothing changed. Check your connection and try again.'
      );
      let sendingThis = false;
      try {
        const recaptchaToken = recaptchaSiteKey
          ? await loadRecaptchaToken(recaptchaSiteKey)
          : undefined;
        // The visitor closed the puzzle, or clicked again
        if ((recaptchaSiteKey && !recaptchaToken) || inFlight.current) {
          return;
        }

        sendingThis = inFlight.current = true;
        setSending(true);
        const response = await fetch(`/public/posts/${previewId}/approval`, {
          method: 'POST',
          body: JSON.stringify({
            decision,
            version,
            name: name.trim(),
            ...(token ? { token } : {}),
            ...(decision === 'changes' ? { note: note.trim() } : {}),
            ...(recaptchaToken ? { recaptchaToken } : {}),
          }),
        });
        if (response.status === 409) {
          onOutdated();
          return;
        }
        if (!response.ok) {
          const { message } = await response.json().catch(() => ({}));
          setError(typeof message === 'string' ? message : failed);
          return;
        }
        localStorage.setItem(REVIEWER_NAME_KEY, name.trim());
        onDecided();
      } catch {
        setError(failed);
      } finally {
        if (sendingThis) {
          inFlight.current = false;
          setSending(false);
        }
      }
    },
    [
      name,
      note,
      previewId,
      token,
      version,
      recaptchaSiteKey,
      refreshing,
      onDecided,
      onOutdated,
    ]
  );

  const busy = sending || refreshing;
  return (
    <form
      noValidate
      className="flex flex-col gap-[12px]"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        decide(asking ? 'changes' : 'approve');
      }}
    >
      {asking && (
        <label className="flex flex-col gap-[6px] text-[14px] font-[500]">
          {t('approval_what_to_change', 'What should change?')}
          <textarea
            ref={noteRef}
            value={note}
            maxLength={2000}
            rows={3}
            onChange={(e) => setNote(e.target.value)}
            className={clsx(FIELD, 'resize-none py-[10px] leading-[22px]')}
          />
        </label>
      )}
      {/* On one line on phones, to leave more of the post in view */}
      <label className="flex items-center gap-[12px] text-[14px] font-[500] lg:flex-col lg:items-stretch lg:gap-[6px]">
        <span className="shrink-0">
          {t('preview_comment_your_name', 'Your name')}
        </span>
        <input
          ref={nameRef}
          value={name}
          maxLength={80}
          autoComplete="name"
          onChange={(e) => setName(e.target.value)}
          className={clsx(FIELD, 'h-[44px] min-w-0')}
        />
      </label>
      {!!error && (
        <p role="alert" className="text-[14px] leading-[20px] text-warnText">
          {error}
        </p>
      )}
      <div className="flex gap-[12px]">
        {asking ? (
          <>
            <Button
              secondary
              className="flex-1"
              disabled={busy}
              onClick={() => {
                setError('');
                if (onBack) {
                  onBack();
                } else {
                  setAsking(false);
                }
              }}
            >
              {t('back', 'Back')}
            </Button>
            <Button type="submit" className="flex-1" loading={busy}>
              {t('approval_send_changes', 'Send changes')}
            </Button>
          </>
        ) : (
          <>
            {!only && (
              <Button
                secondary
                className="flex-1"
                disabled={busy}
                onClick={() => {
                  setError('');
                  setAsking(true);
                }}
              >
                {t('approval_ask_changes', 'Ask for changes')}
              </Button>
            )}
            <Button type="submit" className="flex-1" loading={busy}>
              {t('approval_approve', 'Approve')}
            </Button>
          </>
        )}
      </div>
    </form>
  );
};

const Message: FC<{ title: string; children: ReactNode }> = ({
  title,
  children,
}) => (
  <div aria-live="polite" className="flex flex-col gap-[6px]">
    <h2 className="text-[18px] font-[600] leading-[24px]">{title}</h2>
    <p className="text-[15px] leading-[22px] text-newTextColor/70">
      {children}
    </p>
  </div>
);

const DecisionPanel: FC<{ previewId: string; approval: Approval }> = ({
  previewId,
  approval,
}) => {
  const t = useT();
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [changingMind, setChangingMind] = useState(false);
  const [outdated, setOutdated] = useState(false);
  const { status, version, state } = approval;
  const passed = !dayjs.utc(approval.publishDate).isAfter(dayjs());

  // The page renders the post and its version together, so what the client
  // approves is always what they are looking at.
  const refresh = useCallback(() => {
    startRefresh(() => router.refresh());
  }, []);

  useEffect(() => {
    setChangingMind(false);
    setOutdated(false);
  }, [status, version, state]);

  const form = (only?: Decision) => (
    <DecisionForm
      previewId={previewId}
      token={approval.token}
      version={version}
      only={only}
      refreshing={refreshing}
      onDecided={refresh}
      onOutdated={() => setOutdated(true)}
      onBack={only ? () => setChangingMind(false) : undefined}
    />
  );

  if (isHeldBack(approval)) {
    return (
      <Message title={t('approval_error', 'This post did not go out')}>
        {t(
          'approval_on_hold_hint',
          'The post is on hold. You will get a new version to look at.'
        )}
      </Message>
    );
  }

  if (!outdated && status === 'SAVING') {
    return (
      <>
        <Message title={t('approval_busy', 'This post is being changed')}>
          {t(
            'approval_busy_hint',
            'Look again in a moment to see the new version.'
          )}
        </Message>
        <Button loading={refreshing} onClick={refresh}>
          {t('approval_show_new', 'Show the latest')}
        </Button>
      </>
    );
  }

  if (outdated) {
    return (
      <>
        <Message title={t('approval_outdated', 'Your answer was not saved')}>
          {t(
            'approval_outdated_hint',
            'The post was changed, or someone else answered, while you had it open. See where it stands now.'
          )}
        </Message>
        <Button
          loading={refreshing}
          onClick={() => {
            setOutdated(false);
            refresh();
          }}
        >
          {t('approval_show_new', 'Show the latest')}
        </Button>
      </>
    );
  }

  if (state === 'PUBLISHED') {
    return (
      <Message title={t('approval_live', 'This post is live')}>
        {t(
          'approval_live_hint',
          'It already went out, so there is nothing left to do here.'
        )}
      </Message>
    );
  }

  // A teammate looks at the page, but can't answer for the client
  if (!approval.token && ['WAITING', 'CHANGES'].includes(status)) {
    return (
      <Message
        title={t('approval_client_answers', 'Your client answers here')}
      >
        {t(
          'approval_mark_hint',
          'Use “Mark as approved” when they said yes somewhere else. The history will show your name.'
        )}
      </Message>
    );
  }

  if (status === 'WAITING') {
    return (
      <>
        {passed && (
          <p className="text-[14px] leading-[20px] text-warnText">
            {t(
              'approval_waiting_late',
              'Its time has passed. If you approve it now, it still needs a new time before it goes out.'
            )}
          </p>
        )}
        {form()}
      </>
    );
  }

  if (status === 'CHANGES') {
    return changingMind ? (
      form('approve')
    ) : (
      <>
        <Message title={t('approval_on_hold', 'You asked for changes')}>
          {t(
            'approval_on_hold_hint',
            'The post is on hold. You will get a new version to look at.'
          )}
        </Message>
        <Button secondary onClick={() => setChangingMind(true)}>
          {t('approval_approve_after_all', 'Approve this version after all')}
        </Button>
      </>
    );
  }

  const late = status === 'MISSED';
  // Once its time has come it may already be on its way out
  const canStillChange =
    !!approval.token &&
    (state === 'DRAFT' || (state === 'QUEUE' && !passed));
  return changingMind ? (
    form('changes')
  ) : (
    <>
      <Message
        title={
          late
            ? t('approval_late', 'Approved, but its time has passed')
            : t('approval_thanks', 'Approved. Thank you!')
        }
      >
        {late ? (
          t(
            'approval_late_hint',
            'It will not go out by itself. The person who sent it to you will pick a new time.'
          )
        ) : state === 'QUEUE' && !passed ? (
          <>
            {t('approval_goes_out', 'Goes out')}{' '}
            <RenderPreviewDateClient
              date={approval.publishDate}
              format="ddd D MMM, h:mm A"
            />
            {'. '}
            {t('approval_thanks_close', 'You can close this page.')}
          </>
        ) : (
          t('approval_thanks_close', 'You can close this page.')
        )}
      </Message>
      {canStillChange && (
        <button
          type="button"
          onClick={() => setChangingMind(true)}
          className="-mb-[12px] min-h-[44px] self-start rounded-[8px] text-[14px] font-[600] text-newTextColor/70 underline underline-offset-4 hover:text-newTextColor focus-visible:outline focus-visible:outline-2 focus-visible:outline-btnPrimary"
        >
          {t('approval_changes_instead', 'Ask for changes instead')}
        </button>
      )}
    </>
  );
};

export const ProofSheet: FC<{
  previewId: string;
  approval: Approval;
  channel: {
    name: string;
    profile?: string | null;
    network?: string;
    providerIdentifier?: string;
  };
  // Titles and links the network shows outside the text of the post
  extras: string[];
  comments: ReactNode;
  children: ReactNode;
}> = ({ previewId, approval, channel, extras, comments, children }) => {
  const t = useT();
  const { version, status, history } = approval;
  const timeLabel = useTimeLabel();
  const network = channel.network || channel.name;
  const onHold = status === 'CHANGES';
  const stamped = onHold
    ? 'CHANGES'
    : status === 'APPROVED' || status === 'MISSED'
    ? 'APPROVED'
    : null;
  const stamp = [...history]
    .reverse()
    .find((event) => event.type === stamped && event.version === version);
  const answering =
    status === 'WAITING' &&
    approval.state !== 'PUBLISHED' &&
    !isHeldBack(approval);
  const lastNote = [...history]
    .reverse()
    .find((event) => event.type === 'CHANGES' && event.version < version)?.note;

  return (
    <div className="flex flex-col gap-[12px] lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:grid-rows-[auto_auto_1fr]">
      <section className="relative border border-newTextColor/15 bg-newBgColorInner p-[20px] lg:row-span-3 lg:self-start lg:p-[44px] lg:pb-[48px]">
        <CropMarks />
        <div className="mx-auto flex w-full max-w-[640px] flex-col gap-[16px]">
          <header className="flex flex-col gap-[4px]">
            {answering && (
              <p className="text-[14px] font-[500] leading-[20px] text-newTextColor/70">
                {t('approval_version', 'Version {{version}}', { version })}
              </p>
            )}
            <h1 className="font-serif text-[28px] font-[500] leading-[34px] lg:text-[36px] lg:leading-[42px]">
              {answering
                ? t('approval_question', 'Can this go out?')
                : t('approval_version', 'Version {{version}}', { version })}
            </h1>
            {answering && (
              <p className="text-[15px] leading-[22px] text-newTextColor/70">
                <RenderPreviewDateClient
                  date={approval.publishDate}
                  format="ddd D MMM, h:mm A"
                />
                {` · ${network}`}
              </p>
            )}
          </header>
          {answering && !!lastNote && (
            <div className="border-s-2 border-newTextColor/30 ps-[12px] text-[15px] leading-[22px]">
              <div className="text-newTextColor/70">
                {t('approval_last_note', 'You asked for')}
              </div>
              <p className="whitespace-pre-wrap break-words">“{lastNote}”</p>
            </div>
          )}
          {!!extras.length && (
            <dl>
              {extras.map((extra, index) => (
                <Row
                  key={index}
                  label={t('approval_title_or_link', 'Title or link')}
                >
                  {extra}
                </Row>
              ))}
            </dl>
          )}
          <div className="flex flex-col gap-[8px]">{children}</div>
          {stamp && (
            <Stamp onHold={onHold} name={stamp.name} date={stamp.createdAt} />
          )}
          <dl>
            <Row label={timeLabel(approval)}>
              <RenderPreviewDateClient
                date={approval.publishDate}
                format="ddd D MMM YYYY, h:mm A"
              />
              <div className="text-[13px] font-[400] text-newTextColor/70">
                {t('approval_your_time', 'In your local time')}
              </div>
            </Row>
            <Row label={t('approval_channel', 'Channel')}>
              <span className="inline-flex max-w-full items-center gap-[8px]">
                {!!channel.providerIdentifier && (
                  <img
                    alt=""
                    className="h-[16px] w-[16px] shrink-0 rounded-[4px]"
                    src={`/icons/platforms/${channel.providerIdentifier}.png`}
                  />
                )}
                <span className="min-w-0 break-words">
                  {network}
                  {!!channel.profile && ` (@${channel.profile})`}
                </span>
              </span>
            </Row>
          </dl>
        </div>
      </section>

      {/* On phones the buttons stay in reach while the client reads the post,
          unless the screen is too short to show the whole panel */}
      <section
        className={clsx(
          'flex flex-col gap-[14px] lg:!static',
          PANEL,
          answering &&
            'relative z-[30] [@media(max-width:1024px)]:p-[14px] [@media(min-height:520px)]:sticky [@media(min-height:520px)]:bottom-[8px]'
        )}
      >
        <DecisionPanel previewId={previewId} approval={approval} />
      </section>

      <section className={PANEL}>
        <h2 className="pb-[8px] text-[18px] font-[600]">
          {t('approval_history', 'What happened')}
        </h2>
        <ApprovalHistory history={history} />
      </section>

      <section className={clsx(PANEL, 'h-fit lg:col-start-2')}>
        {comments}
      </section>
    </div>
  );
};
