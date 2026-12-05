import React, { useEffect, useState } from 'react';
import { Crown, LogOut, Receipt, Globe, User as UserIcon } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { billingApi } from '../lib/api';
import { formatLimitMeter, LimitMetric } from '../lib/planLimits';
import { Badge, Button, Card, Skeleton } from '../components/ui';
import { useI18n } from '../i18n';
import { isHapticsEnabled, setHapticsEnabled, tapHaptic } from '../lib/haptics';

const REGIONS = ['all', 'pakistani', 'punjabi', 'asian', 'international'] as const;

/** Account, Plan Usage, Invoices & Settings page (tasks B25 & B36). */
export const AccountPage: React.FC<{ onGoPricing: () => void }> = ({ onGoPricing }) => {
  const { currentUser, isAuthenticated, planInfo, refreshPlan, regionPref, setRegionPref, logout, addToast } = useApp();
  const { language, setLanguage, t } = useI18n();
  const [invoices, setInvoices] = useState<Array<{ invoice_id: string; amount_mock: number; status: string; created_at: string }>>([]);
  const [loadingInv, setLoadingInv] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const [hapticsOn, setHapticsOn] = useState<boolean>(() => isHapticsEnabled());

  useEffect(() => {
    if (!isAuthenticated) return;
    setLoadingInv(true);
    billingApi
      .invoices()
      .then(setInvoices)
      .catch(() => setInvoices([]))
      .finally(() => setLoadingInv(false));
  }, [isAuthenticated, planInfo?.plan?.plan_id]);

  if (!isAuthenticated || !currentUser) {
    return (
      <div className="max-w-4xl mx-auto px-6 py-20 text-center">
        <h2 className="text-2xl font-bold text-white">{t('account.signInPrompt')}</h2>
      </div>
    );
  }

  const isPremium = planInfo?.plan?.plan_id === 'plan_premium';
  const sub = planInfo?.subscription;
  const metrics: LimitMetric[] = ['skips', 'refreshes', 'journeys', 'playlists'];

  const handleCancel = async () => {
    setCancelling(true);
    try {
      await billingApi.cancel();
      await refreshPlan();
      addToast({ type: 'info', title: 'Subscription cancelled', message: 'You will keep Premium until the end of your current period.' });
    } catch (err: any) {
      addToast({ type: 'error', title: 'Could not cancel', message: err.message });
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-6 py-8 space-y-6 pb-28">
      <h1 className="text-2xl font-extrabold text-white">{t('account.title')}</h1>

      {/* Profile */}
      <Card className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-zinc-800 border border-zinc-700 flex items-center justify-center text-teal-400">
            <UserIcon className="w-6 h-6" />
          </div>
          <div>
            <p className="text-base font-bold text-white">{currentUser.username}</p>
            <p className="text-xs text-zinc-400">{currentUser.email}</p>
            <div className="flex items-center gap-2 mt-1">
              <Badge tone={isPremium ? 'teal' : 'neutral'}>{planInfo?.plan?.name || t('pricing.freeName')}</Badge>
              {currentUser.tz && <span className="text-[11px] font-mono text-zinc-500">{currentUser.tz}</span>}
            </div>
          </div>
        </div>
        <Button variant="danger" size="sm" onClick={() => void logout()}>
          <LogOut className="w-4 h-4" /> {t('nav.signOut')}
        </Button>
      </Card>

      {/* Plan & Usage */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Crown className={`w-5 h-5 ${isPremium ? 'text-amber-400' : 'text-zinc-500'}`} />
            <h2 className="text-lg font-bold text-white">{t('account.planTitle')}</h2>
          </div>
          <div className="flex gap-2">
            {!isPremium ? (
              <Button size="sm" onClick={onGoPricing}>{t('pricing.upgradeBtn')}</Button>
            ) : sub?.cancel_at_period_end ? (
              <Badge tone="amber">{t('account.cancelsEnd')}</Badge>
            ) : (
              <Button variant="secondary" size="sm" disabled={cancelling} onClick={handleCancel}>
                {cancelling ? t('account.cancelling') : t('account.cancelPremium')}
              </Button>
            )}
          </div>
        </div>

        {planInfo ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {metrics.map((metric) => {
              const used = planInfo.usage[metric] ?? 0;
              const limit = planInfo.limits[metric];
              const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
              return (
                <div key={metric} className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-zinc-200">{t(`account.metric.${metric}`)}</span>
                    <span className="text-zinc-400 font-mono">{formatLimitMeter({ metric, used, limit })}</span>
                  </div>
                  {limit !== null && (
                    <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                      <div className={`h-full ${pct >= 100 ? 'bg-rose-500' : 'bg-teal-400'}`} style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <Skeleton className="h-20 w-full" />
        )}
      </Card>

      {/* Preferences: Region & Language */}
      <Card className="space-y-4">
        <div className="flex items-center gap-2">
          <Globe className="w-5 h-5 text-teal-400" />
          <h2 className="text-lg font-bold text-white">{t('account.prefsTitle')}</h2>
        </div>

        <div className="space-y-2">
          <p className="text-xs text-zinc-400">{t('account.preferredRegion')}</p>
          <div className="flex flex-wrap gap-2">
            {REGIONS.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={regionPref === id}
                onClick={() => void setRegionPref(id)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium border transition ${
                  regionPref === id
                    ? 'bg-teal-400 text-zinc-950 border-teal-400'
                    : 'bg-zinc-950 text-zinc-300 border-zinc-800 hover:border-zinc-600'
                }`}
              >
                {t(`region.${id}`)}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-zinc-500">{t('account.regionHelp')}</p>
        </div>

        <div className="space-y-2 pt-2 border-t border-zinc-800">
          <p className="text-xs text-zinc-400">{t('account.interfaceLanguage')}</p>
          <div className="flex gap-2">
            <Button variant={language === 'en' ? 'primary' : 'secondary'} size="sm" onClick={() => setLanguage('en')}>
              {t('lang.english')}
            </Button>
            <Button variant={language === 'ur' ? 'primary' : 'secondary'} size="sm" onClick={() => setLanguage('ur')}>
              {t('lang.urdu')}
            </Button>
          </div>
          <p className="text-[11px] text-zinc-500">{t('account.languageHelp')}</p>
        </div>

        <div className="flex items-center justify-between gap-4 pt-2 border-t border-zinc-800">
          <div>
            <p className="text-xs font-medium text-zinc-200">Gentle haptics (mobile)</p>
            <p className="text-[11px] text-zinc-500">Subtle 10ms tap feedback when liking, skipping, or logging a mood.</p>
          </div>
          <Button
            type="button"
            variant={hapticsOn ? 'primary' : 'secondary'}
            size="sm"
            aria-pressed={hapticsOn}
            onClick={() => {
              const next = !hapticsOn;
              setHapticsEnabled(next);
              setHapticsOn(next);
              if (next) tapHaptic();
            }}
          >
            {hapticsOn ? 'On' : 'Off'}
          </Button>
        </div>
      </Card>

      {/* Invoices */}
      <Card className="space-y-4">
        <div className="flex items-center gap-2">
          <Receipt className="w-5 h-5 text-teal-400" />
          <h2 className="text-lg font-bold text-white">{t('account.invoicesTitle')}</h2>
        </div>
        {loadingInv ? (
          <Skeleton className="h-20 w-full" />
        ) : invoices.length === 0 ? (
          <p className="text-xs text-zinc-500">{t('account.noInvoices')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-zinc-800 text-zinc-400">
                <tr>
                  <th className="py-2 pe-4">{t('account.invoiceId')}</th>
                  <th className="py-2 pe-4">{t('account.date')}</th>
                  <th className="py-2 pe-4">{t('account.amount')}</th>
                  <th className="py-2">{t('account.status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60 text-zinc-200">
                {invoices.map((inv) => (
                  <tr key={inv.invoice_id}>
                    <td className="py-2.5 pe-4 font-mono">{inv.invoice_id}</td>
                    <td className="py-2.5 pe-4">{new Date(inv.created_at).toLocaleDateString()}</td>
                    <td className="py-2.5 pe-4 font-mono">PKR {inv.amount_mock}</td>
                    <td className="py-2.5">
                      <Badge tone={inv.status === 'paid' ? 'teal' : inv.status === 'failed' ? 'rose' : 'neutral'}>
                        {inv.status}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
};
