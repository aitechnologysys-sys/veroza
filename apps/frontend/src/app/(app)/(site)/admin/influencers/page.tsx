export const dynamic = 'force-dynamic';
import { InfluencersComponent } from '@gitroom/frontend/components/admin/influencers.component';
import { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Postaryx Admin Influencers',
  description: '',
};

export default async function Page() {
  return (
    <div className="bg-newBgColorInner flex-1 min-w-0 flex-col flex p-[20px] gap-[12px]">
      <InfluencersComponent />
    </div>
  );
}
