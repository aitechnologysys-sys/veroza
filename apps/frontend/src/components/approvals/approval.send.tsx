'use client';

import { FC, useCallback } from 'react';
import copy from 'copy-to-clipboard';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useToaster } from '@gitroom/react/toaster/toaster';

// Without the token the page is a plain preview, which cannot approve anything
export const clientLink = (postId: string, token?: string | null) =>
  `${window.location.origin}/p/${postId}${token ? `?token=${token}` : ''}`;

// Shown after a save that leaves posts waiting: nobody else tells the client.
export const ApprovalSend: FC<{
  posts: { postId: string; channel: string; token?: string }[];
}> = ({ posts }) => {
  const t = useT();
  const toaster = useToaster();

  const message =
    posts.length === 1
      ? t(
          'approval_message',
          'Hi! Here is the next post for {{channel}}. Tap Approve if you are happy with it, or tell me what to change: {{link}}',
          {
            channel: posts[0].channel,
            link: clientLink(posts[0].postId, posts[0].token),
            // Plain text for a chat: escaping would break the link
            interpolation: { escapeValue: false },
          }
        )
      : [
          t(
            'approval_message_many',
            'Hi! Here are the next posts. Open each one, then tap Approve if you are happy with it, or tell me what to change:'
          ),
          ...posts.map((p) => `${p.channel}: ${clientLink(p.postId, p.token)}`),
        ].join('\n');

  const copyText = useCallback((text: string, done: string) => {
    copy(text);
    toaster.show(done, 'success');
  }, []);

  return (
    <div className="flex w-full max-w-[520px] flex-col gap-[20px]">
      <p className="text-[15px] leading-[22px] text-newTextColor/70">
        {t(
          'approval_send_hint',
          'It waits on your calendar until they approve. Anyone with the link can answer, so send it only to your client.'
        )}
      </p>
      <div className="whitespace-pre-line break-words rounded-[10px] border border-newBorder bg-newSettings p-[16px] text-[15px] leading-[22px]">
        {message}
      </div>
      <div className="flex flex-wrap gap-[10px]">
        <Button
          onClick={() =>
            copyText(message, t('approval_message_copied', 'Message copied'))
          }
        >
          {t('approval_copy_message', 'Copy message')}
        </Button>
        {posts.length === 1 && (
          <Button
            secondary
            onClick={() =>
              copyText(
                clientLink(posts[0].postId, posts[0].token),
                t('link_copied_to_clipboard', 'Link copied to clipboard')
              )
            }
          >
            {t('approval_copy_link_only', 'Copy link only')}
          </Button>
        )}
      </div>
    </div>
  );
};
