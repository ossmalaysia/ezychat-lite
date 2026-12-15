// "Can manage AI agents" (docs/manage-ai-agents.md): a team member with the tick manages the AI agents of the
// inboxes they may open, outside the admin pages: `/ai-agents` lists them and `/ai-agents/:agentId` opens one
// (the admin's agent page in its member mode). The server answers only their agents; another one is 404.
import { Navigate, Route, Routes, useParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { useAiAgents } from '../api/ai';
import { useInboxes } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useManagesAiAgents, useRefreshMeOnForbidden } from '../auth/manage-ai';
import { EmptyState, PageHeader, StatusDot } from '@/components/app';
import { ErrorBoundary } from '@/components/app/ErrorBoundary';
import { Card } from '@/components/ui/card';
import { AiMemberPage } from '../admin/AiMemberPage';
import { PresetBadge } from '../admin/PresetBadge';
import { ErrorState, ListSkeleton } from '../admin/adminUi';
import { InboxChip } from '../inbox/InboxChip';

function AgentList() {
  const { t } = useTranslation('admin');
  const agents = useAiAgents();
  const inboxes = useInboxes();
  useRefreshMeOnForbidden(agents.error);
  if (agents.isError && !agents.data)
    return <ErrorState error={agents.error} onRetry={() => void agents.refetch()} />;
  if (!agents.data) return <ListSkeleton />;
  const list = agents.data.agents;
  // The inbox chip shows only with 2+ visible inboxes (never in Lite), as everywhere in the app.
  const visible = (inboxes.data?.inboxes ?? []).filter((i) => !i.removed);
  const inboxOf = (id: number | null) =>
    visible.length > 1 ? visible.find((i) => i.id === id) : undefined;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('manageAi.title')} description={t('manageAi.description')} />
      {list.length === 0 ? (
        <EmptyState title={t('manageAi.emptyTitle')} description={t('manageAi.emptyBody')} />
      ) : (
        <ul className="flex flex-col gap-2" data-testid="managed-agents">
          {list.map((agent) => {
            const inbox = inboxOf(agent.inboxId);
            return (
              <li key={agent.id}>
                <Card className="p-0">
                  <Link
                    to={`/ai-agents/${agent.id}`}
                    className="flex min-h-14 items-center gap-3 rounded-xl px-4 py-3 outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <span className="truncate font-medium">{agent.displayName}</span>
                      <span className="flex flex-wrap items-center gap-2">
                        <PresetBadge preset={agent.preset} />
                        {inbox && <InboxChip inbox={inbox} />}
                        <StatusDot
                          tone={agent.enabled ? 'success' : 'muted'}
                          label={agent.enabled ? t('manageAi.on') : t('manageAi.off')}
                        />
                      </span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </Link>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** `/ai-agents/:agentId`: a positive id only; anything else goes back to the list. */
function AgentRoute() {
  const { agentId = '' } = useParams();
  return /^[1-9]\d{0,9}$/.test(agentId) ? (
    <AiMemberPage manager />
  ) : (
    <Navigate to="/ai-agents" replace />
  );
}

/** `/ai-agents/*`: admins go to their own agent pages; anyone without the tick goes to the chats. */
export function ManagedAgents() {
  const { isAdmin, isLoading } = useAuth();
  const manages = useManagesAiAgents();
  if (isLoading) return <ListSkeleton />;
  if (isAdmin) return <Navigate to="/admin/members" replace />;
  if (!manages) return <Navigate to="/" replace />;
  return (
    <main className="min-h-0 min-w-0 flex-1 overflow-y-auto" data-testid="managed-agents-main">
      <div className="mx-auto w-full max-w-5xl px-4 py-4 sm:py-6">
        <ErrorBoundary>
          <Routes>
            <Route index element={<AgentList />} />
            <Route path=":agentId" element={<AgentRoute />} />
            <Route path="*" element={<Navigate to="/ai-agents" replace />} />
          </Routes>
        </ErrorBoundary>
      </div>
    </main>
  );
}
