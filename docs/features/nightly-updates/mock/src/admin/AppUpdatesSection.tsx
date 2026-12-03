import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, errorMessage } from '../api/client';
import { Banner } from '@/components/app';
import { Badge } from '@/components/ui/badge';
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
import {
  NIGHT_TIMES,
  UPDATE_SCENARIOS,
  appUpdatesKey,
  useAppUpdates,
  type AppUpdatesStatus,
  type UpdateScenario,
} from '@/mock/appUpdates';
import { Field, SaveBar } from './adminUi';

interface Draft {
  enabled: boolean;
  time: string;
}

/**
 * Proposed (nightly-updates): Settings → General card. Admins switch on "Install updates every night"
 * and pick the hour; the background service then downloads, checks and installs the newest release in
 * that hour with no Windows/macOS prompt, restarts and goes back to the old version when the new one
 * does not start. Off by default. Audited before/after as `settings.nightly_updates`.
 */
export function AppUpdatesSection() {
  const { t } = useTranslation('admin');
  const client = useQueryClient();
  const query = useAppUpdates();
  const [draft, setDraft] = useState<Draft>();
  const data = query.data;
  const current: Draft | undefined = data && { enabled: data.enabled, time: data.time };
  const value = draft ?? current;
  const dirty =
    !!draft && !!current && (draft.enabled !== current.enabled || draft.time !== current.time);
  const scenarioId = useId();
  const refresh = (next: AppUpdatesStatus) => {
    client.setQueryData(appUpdatesKey, next);
    setDraft(undefined);
  };
  const save = useMutation({
    mutationFn: (d: Draft) =>
      api<AppUpdatesStatus>('/mock/app-updates', { method: 'PUT', body: d }),
    onSuccess: refresh,
  });
  const scenario = useMutation({
    mutationFn: (s: UpdateScenario) =>
      api<AppUpdatesStatus>('/mock/app-updates/scenario', { method: 'PUT', body: { scenario: s } }),
    onSuccess: refresh,
  });
  const change = (patch: Partial<Draft>) => value && setDraft({ ...value, ...patch });
  const blocked = data?.blocked ?? null;
  const at = (iso: string) => formatDateTime(Date.parse(iso));

  return (
    <Card data-testid="app-updates-settings">
      <CardHeader>
        <div className="flex items-center justify-between gap-4">
          <CardTitle>{t('mockUpdates.title')}</CardTitle>
          <Badge variant="outline">{t('mockUpdates.proposed')}</Badge>
        </div>
        <CardDescription>
          {data
            ? data.available
              ? t('mockUpdates.versionAvailable', {
                  version: data.currentVersion,
                  next: data.available,
                })
              : t('mockUpdates.versionCurrent', { version: data.currentVersion })
            : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {data?.last?.status === 'success' && (
          <Banner tone="info">
            {t('mockUpdates.lastSuccess', {
              from: data.last.from,
              version: data.last.version,
              at: at(data.last.at),
            })}
          </Banner>
        )}
        {data?.last && data.last.status !== 'success' && (
          <Banner tone="warning" title={t('mockUpdates.lastFailedTitle')}>
            {t('mockUpdates.lastRolledBack', {
              version: data.last.version,
              from: data.last.from,
              at: at(data.last.at),
            })}
          </Banner>
        )}

        <div className="flex items-start justify-between gap-4">
          <div>
            <Label htmlFor="app-updates-enabled">{t('mockUpdates.enable')}</Label>
            <p className="mt-1 text-sm text-muted-foreground">{t('mockUpdates.enableHelp')}</p>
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
          <Banner tone="info" title={t('mockUpdates.needsServiceTitle')}>
            {data?.onThisComputer
              ? t('mockUpdates.needsService')
              : t('mockUpdates.needsServiceRemote')}
          </Banner>
        )}
        {blocked === 'not_installed' && (
          <Banner tone="info" title={t('mockUpdates.notInstalledTitle')}>
            {t(
              data?.platform === 'darwin'
                ? 'mockUpdates.notInstalledMac'
                : 'mockUpdates.notInstalledWindows',
            )}
          </Banner>
        )}

        {value?.enabled && !blocked && (
          <Field label={t('mockUpdates.time')} hint={t('mockUpdates.timeHelp')}>
            {(p) => (
              <Select value={value.time} onValueChange={(time) => change({ time })}>
                <SelectTrigger
                  {...p}
                  className="h-11 w-full md:h-9 md:max-w-48"
                  data-testid="app-updates-time"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {NIGHT_TIMES.map((time) => (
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
            {data.waiting
              ? t('mockUpdates.waitingSending', { until: data.waiting.until })
              : data.available
                ? t('mockUpdates.nextInstall', {
                    version: data.available,
                    at: data.nextRun ? at(data.nextRun) : data.time,
                  })
                : t('mockUpdates.nextCheck', { at: data.nextRun ? at(data.nextRun) : data.time })}
          </p>
        )}

        <div className="space-y-1 rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
          <p>{t('mockUpdates.whatHappens')}</p>
          <p>{t('mockUpdates.safety')}</p>
          <p>{t('mockUpdates.manual')}</p>
          <p>{t('mockUpdates.alsoInWindow')}</p>
        </div>

        {(save.error || query.error || scenario.error) && (
          <Banner tone="danger">{errorMessage(save.error || query.error || scenario.error)}</Banner>
        )}
        <SaveBar dirty={dirty}>
          <Button
            size="touch"
            disabled={!dirty || save.isPending}
            onClick={() => value && save.mutate(value)}
            data-testid="app-updates-save"
          >
            {t('settings.save')}
          </Button>
        </SaveBar>

        <div
          className="flex flex-col gap-3 rounded-lg border border-dashed px-3 py-3"
          data-testid="mock-app-updates-controls"
        >
          <Badge variant="outline" className="self-start">
            {t('mockUpdates.mockControls')}
          </Badge>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span id={scenarioId} className="text-sm font-medium">
              {t('mockUpdates.mockScenario')}
            </span>
            <Select
              value={data?.scenario ?? 'service'}
              onValueChange={(s) => scenario.mutate(s as UpdateScenario)}
            >
              <SelectTrigger
                aria-labelledby={scenarioId}
                className="h-11 w-full md:h-9 md:w-auto"
                data-testid="mock-app-updates-scenario"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {UPDATE_SCENARIOS.map((s) => (
                  <SelectItem key={s} value={s}>
                    {t(`mockUpdates.scenario.${s}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
