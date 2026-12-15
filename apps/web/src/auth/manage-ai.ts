import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../api/client';
import { qk } from '../api/queries';
import { useAuth } from './AuthProvider';

/**
 * "Can manage AI agents" (docs/manage-ai-agents.md): a team member with the tick gets the "AI agents" place
 * and the agent pages of their own inboxes. Admins manage agents on their own pages.
 */
export function useManagesAiAgents(): boolean {
  const { user, isAdmin } = useAuth();
  return !isAdmin && user?.canManageAi === true;
}

/**
 * A 403 on a member's agent request means an admin removed the tick (or the role) meanwhile: read `/me` again,
 * so the "AI agents" place and its pages go away at once instead of showing an error.
 */
export function useRefreshMeOnForbidden(...errors: unknown[]): void {
  const qc = useQueryClient();
  const forbidden = errors.some((error) => error instanceof ApiError && error.status === 403);
  useEffect(() => {
    if (forbidden) void qc.invalidateQueries({ queryKey: qk.me });
  }, [forbidden, qc]);
}
