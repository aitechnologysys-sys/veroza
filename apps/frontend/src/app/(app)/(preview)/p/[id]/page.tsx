import { internalFetch } from '@gitroom/helpers/utils/internal.fetch';
import { sanitizePostContent } from '@gitroom/helpers/utils/sanitize.post.content';
export const dynamic = 'force-dynamic';
import { Metadata } from 'next';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';
import SafeImage from '@gitroom/react/helpers/safe.image';
import clsx from 'clsx';
import { CommentsComponents } from '@gitroom/frontend/components/preview/comments.components';
import { PreviewCommentsProvider } from '@gitroom/frontend/components/preview/preview.comments.context';
import { PostContentClient } from '@gitroom/frontend/components/preview/post.content.client';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import { VideoOrImage } from '@gitroom/react/helpers/video.or.image';
import { ProofSheet } from '@gitroom/frontend/components/approvals/proof.sheet';
import { CopyClient } from '@gitroom/frontend/components/preview/copy.client';
import { getT } from '@gitroom/react/translation/get.translation.service.backend';
import { RenderPreviewDateClient } from '@gitroom/frontend/components/preview/render.preview.date.client';
import { CreationMethodBadge } from '@gitroom/frontend/components/launches/creation.method.badge';

dayjs.extend(utc);
export const metadata: Metadata = {
  title: `${isGeneralServerSide() ? 'Postaryx' : 'Postaryx'} Preview`,
  description: '',
  // The address contains the secret of the client's link
  referrer: 'strict-origin',
};
// Only the link the team sends to the client carries the token. The team itself
// opens the page with `share`, and is recognised by its login.
const readApproval = async (
  id: string,
  { token, share }: { token?: string; share?: string } = {}
) => {
  if (token) {
    const response = await internalFetch(
      `/public/posts/${id}/approval?token=${encodeURIComponent(token)}`
    );
    const { approval } = await response.json();
    return approval ? { ...approval, token } : null;
  }
  if (share) {
    const response = await internalFetch(`/posts/${id}/approval`);
    return response.ok ? (await response.json()).approval : null;
  }
  return null;
};

export default async function Auth(
  props: {
    params: Promise<{
      id: string;
    }>;
    searchParams?: Promise<{
      share?: string;
      token?: string;
    }>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;

  const {
    id
  } = params;

  // Read before the post: if it is edited in between, approving is refused
  // instead of counting for a version nobody saw
  const approval = await readApproval(id, searchParams);
  const post = await (await internalFetch(`/public/posts/${id}`)).json();
  const t = await getT();
  const logo = (
    // Not a Link: tracking that starts on the next page would still run when the
    // client goes back to this one
    <a
      href="/"
      className="flex items-center gap-[10px] text-textColor"
    >
      <SafeImage
        src={'/logos/01_Postaryx_Main_Logo_Dark.svg'}
        width={170}
        height={32}
        alt="Postaryx"
      />
    </a>
  );
  if (!post.length) {
    return (
      <div className="mx-auto w-full max-w-[640px] p-[12px] flex flex-col gap-[12px] text-newTextColor">
        <div className="flex bg-newBgColorInner rounded-[12px] min-h-[80px] px-[20px] py-[12px] items-center">
          {logo}
        </div>
        <div className="flex flex-col gap-[8px] rounded-[12px] border border-newTextColor/15 bg-newBgColorInner p-[20px] lg:p-[32px]">
          <h1 className="font-serif text-[28px] font-[500] leading-[34px]">
            {t('approval_link_broken', 'This link does not work')}
          </h1>
          <p className="text-[15px] leading-[22px] text-newTextColor/70">
            {t(
              'approval_link_broken_hint',
              'It may be old or incomplete. Ask the person who sent it to you for a new one.'
            )}
          </p>
        </div>
      </div>
    );
  }
  // A draft that was never sent, or a post that doesn't need a yes, shows as before
  const asksClient = !!approval && !['NOT_ASKED', 'OFF'].includes(approval.status);
  const posts = post.map((p: any, index: number) => (
    <div
      key={String(p.id)}
      className="bg-newBgColorInner border border-newTableBorder rounded-[12px] p-[20px]"
    >
      <div className="flex gap-[12px]">
        <div>
          <div className="flex shrink-0 rounded-full relative">
            <div className="w-[50px] h-[50px] z-[20]">
              <img
                className="w-full h-full relative z-[20] bg-newBgColor aspect-square rounded-full"
                alt={post[0].integration.name}
                src={post[0].integration.picture}
              />
            </div>
            <div className="absolute -end-[5px] -bottom-[5px] w-[24px] h-[24px] z-[20]">
              <img
                className="w-full h-full bg-newBgColor aspect-square rounded-full"
                alt={post[0].integration.providerIdentifier}
                src={`/icons/platforms/${post[0].integration.providerIdentifier}.png`}
              />
            </div>
          </div>
        </div>
        <div className="flex-1 flex flex-col gap-[8px] min-w-0">
          <div className="flex items-center gap-[8px]">
            <h2 className="text-[14px] font-[600]">
              {post[0].integration.name}
            </h2>
            <span className="text-[14px] text-newTextColor/70">
              @{post[0].integration.profile}
            </span>
            {index === 0 && (
              <CreationMethodBadge
                creationMethod={p.creationMethod}
                size="md"
              />
            )}
          </div>
          <div className="flex flex-col gap-[16px]">
            <PostContentClient
              postId={p.id}
              html={sanitizePostContent(p.content)}
            />
            {!!JSON.parse(p?.image || '[]').length && (
              <div className="flex w-full gap-[10px]">
                {JSON.parse(p?.image || '[]').map((p: any) => (
                  <div
                    key={p.name}
                    className="flex-1 rounded-[10px] max-h-[500px] overflow-hidden"
                  >
                    <VideoOrImage
                      isContain={true}
                      src={p.path}
                      autoplay={true}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  ));

  return (
    <PreviewCommentsProvider
      previewId={post[0].id}
      postIds={post.map((p: any) => p.id)}
      organizationId={post[0].organizationId}
    >
      <div
        className={clsx(
          'mx-auto w-full max-w-[1346px] p-[12px] flex flex-col text-newTextColor',
          asksClient ? 'gap-[12px]' : 'gap-[8px]'
        )}
      >
        <div
          className={clsx(
            'flex bg-newBgColorInner rounded-[12px] lg:min-h-[80px] px-[20px] py-[12px] items-center gap-[20px] flex-wrap',
            asksClient ? 'min-h-[56px]' : 'min-h-[80px]'
          )}
        >
          {logo}
          <div className="flex-1" />
          <div className="flex items-center gap-[20px] text-[14px] text-textItemBlur">
            {!asksClient && (
              <div>
                {t('publication_date', 'Publication Date:')}{' '}
                <span className="text-newTextColor">
                  <RenderPreviewDateClient date={post[0].publishDate} />
                </span>
              </div>
            )}
            {!!searchParams?.share && (
              <>
                <div className="w-[1px] h-[20px] bg-blockSeparator" />
                <CopyClient token={approval?.token} />
              </>
            )}
          </div>
        </div>

        {asksClient ? (
          <ProofSheet
            previewId={post[0].id}
            // Without the token the team sees the page, but can't answer for the client
            approval={{ ...approval, token: searchParams?.token }}
            channel={post[0].integration}
            extras={post[0].shownSettings}
            comments={<CommentsComponents previewId={post[0].id} asksClient={true} />}
          >
            {posts}
          </ProofSheet>
        ) : (
          <div className="flex flex-col lg:flex-row gap-[8px]">
            <div className="flex-1 flex flex-col gap-[8px]">
              {!approval && post[0].waitsForAnswer && (
                <p className="rounded-[12px] bg-warnSoft px-[20px] py-[12px] text-[14px] leading-[20px] text-warnText">
                  {t(
                    'approval_only_preview',
                    'This link only shows the post. To approve it or ask for changes, use the link your team sent you.'
                  )}
                </p>
              )}
              {posts}
            </div>
            <div className="w-full lg:w-[380px] lg:flex-shrink-0">
              <div className="bg-newBgColorInner border border-newTableBorder rounded-[12px] p-[20px] lg:sticky lg:top-[12px]">
                <CommentsComponents previewId={post[0].id} />
              </div>
            </div>
          </div>
        )}
      </div>
    </PreviewCommentsProvider>
  );
}
