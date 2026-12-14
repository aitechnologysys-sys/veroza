import { notFound } from 'next/navigation';
import { isAiAgentEnabled } from '@gitroom/helpers/utils/feature.flags';
import { Metadata } from 'next';
import { Agent } from '@gitroom/frontend/components/agents/agent';
export const metadata: Metadata = {
  title: 'Postaryx - Agent',
  description: 'agents',
};
export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  // the in-app AI agent, off unless POSTARYX_ENABLE_AI_AGENT is "true"
  // (docs/automation-feature-flags.md)
  if (!isAiAgentEnabled()) {
    notFound();
  }
  return <Agent>{children}</Agent>;
}
