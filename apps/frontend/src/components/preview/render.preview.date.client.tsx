'use client';

import dynamic from 'next/dynamic';

const RenderPreviewDate = dynamic(
  () =>
    import('@gitroom/frontend/components/preview/render.preview.date').then(
      (mod) => mod.RenderPreviewDate
    ),
  { ssr: false }
);

// Only in the browser: the server doesn't know the reader's timezone
export const RenderPreviewDateClient = ({
  date,
  format,
}: {
  date: string;
  format?: string;
}) => {
  return <RenderPreviewDate date={date} format={format} />;
};
