export const dynamic = 'force-dynamic';
import { Metadata } from 'next';
import { TodayComponent } from '@gitroom/frontend/components/today/today.component';
export const metadata: Metadata = {
  title: 'Postaryx Today',
  description: '',
};
export default async function Index() {
  return <TodayComponent />;
}
