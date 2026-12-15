import { useAuth } from './AuthProvider';

/**
 * "Can manage AI agents" (docs/manage-ai-agents.md): a team member with the tick gets the "AI agents" place
 * and the agent pages of their own inboxes. Admins manage agents on their own pages.
 */
export function useManagesAiAgents(): boolean {
  const { user, isAdmin } = useAuth();
  return !isAdmin && user?.canManageAi === true;
}
