import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAiMember } from '../api/ai';
import { useMockAgents } from './agents';
import { useMockEdition } from './edition';
import { useMockGroups } from './groups';
import {
  GROUP_AGENT_SCENARIOS,
  demoGroupsOf,
  setGroupAgentFacts,
  setGroupAgentScenario,
  useGroupAgentScenario,
  useGroupSetups,
  type GroupAgentScenario,
} from './groupAgentSetup';
import { useMockInboxes } from './inboxes';

/** The first message of the long example: number, group, role, hand-off rules and two Business context texts. */
export const LONG_EXAMPLE = [
  'Create a new AI agent for the group Reseller Group Penang on Kopi Apong, and set its knowledge and instructions.',
  '',
  'Instructions:',
  'You help the resellers in this WhatsApp group. You are not a sales agent for the public.',
  '- Answer questions about wholesale prices, minimum order, stock and delivery days from the Business context only.',
  '- Keep prices and product names exactly as written. Never give a discount or a price that is not in the list.',
  '- When a reseller posts an order, repeat the items and quantities so they can check them, then say that our team confirms the order.',
  '- Reply in the language of the message: Malay, English or Chinese. One to three short sentences.',
  '- Stay quiet on greetings, thanks and chat between resellers.',
  '- Never talk about another reseller’s order, price or payment.',
  '- If two messages ask the same thing, answer once and quote the first one.',
  '',
  'Hand-off rules:',
  '- A reseller asks for credit terms or a special price',
  '- A reseller complains about a late or damaged delivery',
  '- An order above 200 cartons',
  '',
  'Knowledge – Wholesale price list:',
  'Kopi O 3-in-1 (20 sachets): RM 11.50 a box, 24 boxes a carton. Teh Tarik 3-in-1 (20 sachets): RM 12.80 a box, 24 boxes a carton. Minimum order: 5 cartons, mixed.',
  'Free delivery in Penang island above 20 cartons.',
  '',
  'Knowledge – Delivery days:',
  'Georgetown and Bayan Lepas: Tuesday and Friday. Butterworth and Seberang Perai: Wednesday. Orders before 3 pm go out on the next delivery day.',
].join('\n');

/** Keeps the stand-in "server" of the group-agent flow in step with the mock's stores. */
export function useGroupAgentFacts(admin: boolean) {
  const { agents } = useMockAgents();
  const { inboxes } = useMockInboxes();
  const lite = useMockEdition() === 'lite';
  const groups = useMockGroups().data?.groups ?? [];
  const setups = useGroupSetups();
  const member = useAiMember().data;
  const first = inboxes[0]?.id ?? null;
  // The agent on the first number shows the server's name (useAgents.ts).
  const named = agents.map((a) =>
    member && first && a.inboxId === first ? { ...a, name: member.settings.displayName } : a,
  );
  setGroupAgentFacts({
    admin,
    lite,
    agents: lite ? named.filter((a) => a.inboxId === first).slice(0, 1) : named,
    maxAgents: Math.max(1, inboxes.length),
    inboxes: inboxes.map((i) => ({
      id: i.id,
      name: i.name,
      number: i.number,
      groups: i.type === 'linked_phone',
    })),
    groups: demoGroupsOf(groups, first, named.find((a) => a.inboxId === first)?.name ?? null).map(
      (g) => {
        // A group given to an agent through Ask Ezy has that agent.
        const holder = named.find((a) => setups[a.id]?.groups.some((x) => x.jid === g.jid));
        return holder ? { ...g, agent: holder.name } : g;
      },
    ),
  });
}

/**
 * Proposed (ask-ezy-group-agent), mock only: pick what the stand-in does next (a refusal, the Lite view with no
 * agent yet, a slow Apply) and send the long example message.
 */
export function AskEzyGroupAgentMock({ onSend }: { onSend?: (question: string) => void }) {
  const { t } = useTranslation('inbox');
  const scenario = useGroupAgentScenario();
  const id = useId();
  return (
    <div
      className="flex flex-col gap-2 rounded-lg border border-dashed px-3 py-2 text-xs"
      data-testid="mock-ask-ezy-group-agent"
    >
      <Badge variant="outline" className="self-start">
        {t('askEzy.groupAgent.mock.badge')}
      </Badge>
      <label htmlFor={id} className="font-medium">
        {t('askEzy.groupAgent.mock.label')}
      </label>
      <Select
        value={scenario}
        onValueChange={(v) => setGroupAgentScenario(v as GroupAgentScenario)}
      >
        <SelectTrigger
          id={id}
          className="min-h-11 w-full md:min-h-9"
          data-testid="mock-group-agent-scenario"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {GROUP_AGENT_SCENARIOS.map((s) => (
            <SelectItem key={s} value={s} className="min-h-11 md:min-h-8">
              {t(`askEzy.groupAgent.mock.scenario.${s}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {onSend && (
        <Button
          variant="outline"
          size="sm"
          className="self-start pointer-coarse:min-h-11"
          data-testid="mock-group-agent-long"
          onClick={() => onSend(LONG_EXAMPLE)}
        >
          {t('askEzy.groupAgent.mock.long')}
        </Button>
      )}
    </div>
  );
}
