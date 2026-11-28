import React, { useState } from 'react';
import {
  Ban,
  FileCode2,
  Flame,
  Inbox,
  LayoutDashboard,
  Rocket,
  Users,
} from 'lucide-react';
import { SuppressionView } from './features/suppression/SuppressionView';
import { CampaignsView } from './views/CampaignsView';
import { DashboardView } from './views/DashboardView';
import { LeadsListsView } from './views/LeadsListsView';
import { SendersWarmupView } from './views/SendersWarmupView';
import { TemplateStudioView } from './views/TemplateStudioView';
import { UniboxView } from './views/UniboxView';

type NavKey =
  | 'dashboard'
  | 'leads'
  | 'senders'
  | 'templates'
  | 'campaigns'
  | 'unibox'
  | 'suppression';

const NAV_ITEMS: Array<{
  key: NavKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: 'dashboard', label: 'Analytics', icon: LayoutDashboard },
  { key: 'leads', label: 'Leads & Lists', icon: Users },
  { key: 'senders', label: 'Senders & Warmup', icon: Flame },
  { key: 'templates', label: 'Template Studio', icon: FileCode2 },
  { key: 'campaigns', label: 'Campaigns', icon: Rocket },
  { key: 'unibox', label: 'Unibox Replies', icon: Inbox },
  { key: 'suppression', label: 'Suppression / DNC', icon: Ban },
];

export function App() {
  const [active, setActive] = useState<NavKey>('dashboard');

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      <aside className="w-60 shrink-0 border-r border-slate-200 bg-white px-4 py-5">
        <div className="mb-6 flex items-center gap-2 px-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600 font-bold text-white text-sm">
            M
          </div>
          <span className="font-semibold tracking-tight text-slate-900">MailForge</span>
        </div>

        <nav className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActive(item.key)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </nav>
      </aside>

      <main className="flex-1 p-6 lg:p-8">
        <div className="mx-auto max-w-6xl">
          {active === 'dashboard' && <DashboardView />}
          {active === 'leads' && <LeadsListsView />}
          {active === 'senders' && <SendersWarmupView />}
          {active === 'templates' && <TemplateStudioView />}
          {active === 'campaigns' && <CampaignsView />}
          {active === 'unibox' && <UniboxView />}
          {active === 'suppression' && <SuppressionView />}
        </div>
      </main>
    </div>
  );
}
