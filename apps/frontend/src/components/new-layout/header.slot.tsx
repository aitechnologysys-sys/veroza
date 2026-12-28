'use client';

import { FC, ReactNode, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';

type Slot = 'tools' | 'sub';
const slotId = (name: Slot) => `header-${name}`;

const looks: Record<Slot, string> = {
  tools:
    'flex items-center gap-[8px] empty:hidden mobile:order-last mobile:basis-full mobile:min-w-0',
  sub: 'text-[16px] leading-[24px] mobile:text-[13px] mobile:leading-[18px] text-glassMuted truncate empty:hidden',
};

// The places in the top bar that the current page fills
export const HeaderTarget: FC<{ name: Slot }> = ({ name }) => (
  <div id={slotId(name)} className={looks[name]} />
);

// A portal, so the controls keep the context of the page they belong to
export const HeaderSlot: FC<{ name: Slot; children: ReactNode }> = ({
  name,
  children,
}) => {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  // before the first paint, so the header does not jump
  useLayoutEffect(() => {
    setTarget(document.getElementById(slotId(name)));
  }, [name]);
  return target && createPortal(children, target);
};
