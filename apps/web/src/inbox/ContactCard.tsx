// A shared WhatsApp contact card in a message bubble: each contact's name and numbers, and a Message button that
// opens New chat with the number and name filled in (only for people who may start a new chat).
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MessageSquare, UserRound } from 'lucide-react';
import type { Message } from '@ezychat/shared';
import { Button } from '@/components/ui/button';
import { useNewChatStatus } from '../api/new-chat';
import { chatPhone, parseContactCard } from '../lib/contact-card';
import { NewChatDialog } from './NewChatDialog';

export function ContactCards({ message }: Readonly<{ message: Message }>) {
  const { t } = useTranslation('inbox');
  const status = useNewChatStatus();
  const [open, setOpen] = useState<{ name: string; phone: string } | null>(null);
  const contacts = parseContactCard(message.body);
  const canStart = !!status.data?.allowed && status.data.inboxes.length > 0;
  if (!contacts.length) return null;
  return (
    <div className="mb-1 flex flex-col gap-1" aria-label={t('message.contactCard.label')}>
      {contacts.map((contact, index) => {
        const phone = contact.phones.map(chatPhone).find((p): p is string => p !== null);
        return (
          <div
            key={index}
            data-testid="contact-card"
            className="flex min-w-0 flex-col gap-1 rounded-md bg-muted/70 px-3 py-2 sm:min-w-60"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                className="flex size-10 shrink-0 items-center justify-center rounded-full border bg-background text-muted-foreground"
              >
                <UserRound className="size-5" />
              </span>
              <span className="min-w-0 flex-1 break-words">
                <span className="block font-medium">{contact.name}</span>
                {contact.phones.map((number) => (
                  <span key={number} className="block text-xs text-muted-foreground">
                    {number}
                  </span>
                ))}
              </span>
            </div>
            {canStart && phone && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="self-start text-primary"
                aria-label={t('message.contactCard.messageNamed', { name: contact.name })}
                onClick={() => setOpen({ name: contact.name.slice(0, 100), phone })}
              >
                <MessageSquare aria-hidden="true" />
                {t('message.contactCard.message')}
              </Button>
            )}
          </div>
        );
      })}
      {open && status.data && (
        <NewChatDialog
          status={status.data}
          initialPhone={open.phone}
          initialName={open.name}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
