import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { APP_UPDATES_TIMES, type AppUpdatesTime } from '@ezychat/shared';
import { errorMessage } from '../api/client';
import { useAppUpdates, useUpdateAppUpdates } from '../api/app-updates';
import { Banner } from '@/components/app';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { formatDateTime } from '@/lib/format';
import { Field, SaveBar } from './adminUi';

interface Draft {
  enabled: boolean;
  time: AppUpdatesTime;
}

/**
 * Settings → General: "Install updates every night" (docs/nightly-updates.md). The background service installs
 * the newest official release in the chosen hour, with no Windows prompt, and goes back to the old version when the
 * new one does not start. Off by default; the same setting as the Status & Service window.
 */
export function AppUpdatesSection() {
  const { t } = useTranslation('admin');
  const query = useAppUpdates();
  const save = useUpdateAppUpdates();
  const [draft, setDraft] = useState<Draft>();
  const data = query.data;
  const current: Draft | undefined = data && { enabled: data.enabled, time: data.time };
  const value = draft ?? current;
  const dirty =
    !!draft && !!current && (draft.enabled !== current.enabled || draft.time !== current.time);
  const change = (patch: Partial<Draft>) => value && setDraft({ ...value, ...patch });
  const blocked = data?.blocked ?? null;
  const at = (iso: string) => formatDateTime(Date.parse(iso));

  return (
    <Card data-testid="app-updates-settings">
      <CardHeader>
        <CardTitle>{t('appUpdates.title')}</CardTitle>
        <CardDescription>
          {data
            ? data.available
              ? t('appUpdates.versionAvailable', {
                  version: data.currentVersion,
                  next: data.available,
                })
              : t('appUpdates.versionCurrent', { version: data.currentVersion })
            : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {data?.last?.status === 'success' && (
          <Banner tone="info">
            {t('appUpdates.lastSuccess', {
              from: data.last.from,
              version: data.last.version,
              at: at(data.last.at),
            })}
          </Banner>
        )}
        {data?.last?.status === 'rolled_back' && (
          <Banner tone="warning" title={t('appUpdates.lastFailedTitle')}>
            {t('appUpdates.lastRolledBack', {
              version: data.last.version,
              from: data.last.from,
              at: at(data.last.at),
            })}
          </Banner>
        )}

        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="app-updates-enabled">{t('appUpdates.enable')}</Label>
            <p className="mt-1 text-sm text-muted-foreground">{t('appUpdates.enableHelp')}</p>
          </div>
          <Label
            htmlFor="app-updates-enabled"
            className="flex min-h-11 min-w-11 shrink-0 items-center justify-center"
          >
            <Switch
              id="app-updates-enabled"
              checked={value?.enabled ?? false}
              onCheckedChange={(enabled) => change({ enabled })}
              disabled={!value || (!!blocked && !value.enabled)}
            />
          </Label>
        </div>

        {blocked === 'needs_service' && (
          <Banner tone="info" title={t('appUpdates.needsServiceTitle')}>
            {data?.onThisComputer
              ? t('appUpdates.needsService')
              : t('appUpdates.needsServiceRemote')}
          </Banner>
        )}
        {blocked === 'not_installed' && (
          <Banner tone="info" title={t('appUpdates.notInstalledTitle')}>
            {t('appUpdates.notInstalledWindows')}
          </Banner>
        )}
        {(blocked === 'unsupported_os' || blocked === 'edition_unsupported') && (
          <Banner tone="info" title={t('appUpdates.unsupportedTitle')}>
            {t(
              blocked === 'unsupported_os'
                ? 'appUpdates.unsupportedOs'
                : 'appUpdates.editionUnsupported',
            )}
          </Banner>
        )}

        {value?.enabled && !blocked && (
          <Field
            label={t('appUpdates.time')}
            hint={`${t('appUpdates.timeHelp')} ${t('appUpdates.timeZone', { zone: data?.timeZone ?? '' })}`}
          >
            {(p) => (
              <Select
                value={value.time}
                onValueChange={(time) => change({ time: time as AppUpdatesTime })}
              >
                <SelectTrigger
                  {...p}
                  className="h-11 w-full md:h-9 md:max-w-48"
                  data-testid="app-updates-time"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {APP_UPDATES_TIMES.map((time) => (
                    <SelectItem key={time} value={time}>
                      {time}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        )}

        {data && !dirty && data.enabled && !blocked && (
          <p className="text-sm font-medium" role="status" data-testid="app-updates-next">
            {data.waiting === 'sending'
              ? t('appUpdates.waitingSending')
              : data.available && data.nextAt
                ? t('appUpdates.nextInstall', { version: data.available, at: at(data.nextAt) })
                : t('appUpdates.upToDate')}
          </p>
        )}

        <div className="space-y-1 rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
          <p>{t('appUpdates.whatHappens')}</p>
          <p>{t('appUpdates.safety')}</p>
          <p>{t('appUpdates.manual')}</p>
          <p>{t('appUpdates.alsoInWindow')}</p>
        </div>

        {(save.error || query.error) && (
          <Banner tone="danger">{errorMessage(save.error || query.error)}</Banner>
        )}
        <SaveBar dirty={dirty}>
          <Button
            size="touch"
            disabled={!dirty || save.isPending}
            onClick={() => value && save.mutate(value, { onSuccess: () => setDraft(undefined) })}
            data-testid="app-updates-save"
          >
            {t('settings.save')}
          </Button>
        </SaveBar>
      </CardContent>
    </Card>
  );
}
