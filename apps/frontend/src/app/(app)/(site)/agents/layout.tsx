import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Agent } from '@gitroom/frontend/components/agents/agent';
import { isAiAgentEnabled } from '@gitroom/helpers/utils/feature.flags';
export const metadata: Metadata = {
  title: 'Postaryx - Agent',
  description: 'agents',
};
export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!isAiAgentEnabled()) {
    redirect('/launches');
  }
  return <Agent>{children}</Agent>;
}
