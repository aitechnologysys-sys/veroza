'use client';

import { FC } from 'react';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';

export const RenderPreviewDate: FC<{ date: string; format?: string }> = ({
  date,
  format = 'MMMM D, YYYY h:mm A',
}) => {
  return <>{fromUtc(date).format(format)}</>;
};
