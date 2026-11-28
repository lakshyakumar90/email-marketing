import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Ban,
  FileCode2,
  Flame,
  Inbox,
  LayoutDashboard,
  Moon,
  Rocket,
  Sun,
  Users,
} from 'lucide-react';
import { Badge, Button, Separator } from './components/ui';
import { SuppressionView } from './features/suppression/SuppressionView';
import { useWorkspace } from './lib/store';
import { useTheme } from './lib/theme';
import { cn } from './lib/utils';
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
  const location = useLocation();
  const navigate = useNavigate();
  const segment = location.pathname.split('/')[1] || 'dashboard';
  const active: NavKey = NAV_ITEMS.some(item => item.key === segment) ? segment as NavKey : 'dashboard';
  const setActive = (key: NavKey) => navigate(key === 'dashboard' ? '/' : `/${key}`);
  const { theme, toggleTheme } = useTheme();
  const { replies, campaigns } = useWorkspace();

  const unreadReplies = replies.filter((r) => !r.isRead).length;
  const runningCampaigns = campaigns.filter((c) => c.status === 'running').length;
  const isFullViewportView = active === 'unibox' || active === 'templates';

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground font-sans">
      {/* Sidebar */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-card">
        <div className="flex h-14 items-center justify-between px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground shadow-sm">
              M
            </div>
            <div className="leading-tight">
              <div className="text-sm font-semibold tracking-tight text-foreground">MailForge</div>
              <div className="text-[11px] text-muted-foreground">Outreach Engine</div>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
        </div>

        <Separator />

        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActive(item.key)}
                className={cn(
                  'flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {item.label}
                </span>
                {item.key === 'unibox' && unreadReplies > 0 && (
                  <Badge
                    variant={isActive ? 'secondary' : 'info'}
                    className="h-5 px-1.5 text-[11px]"
                  >
                    {unreadReplies}
                  </Badge>
                )}
                {item.key === 'campaigns' && runningCampaigns > 0 && (
                  <Badge
                    variant={isActive ? 'secondary' : 'success'}
                    className="h-5 px-1.5 text-[11px]"
                  >
                    {runningCampaigns}
                  </Badge>
                )}
              </button>
            );
          })}
        </nav>

        <Separator />

        <div className="p-3">
          <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
            <span className="text-muted-foreground">Theme</span>
            <Button variant="outline" size="sm" onClick={toggleTheme} className="h-7 gap-1.5 px-2.5">
              {theme === 'dark' ? (
                <>
                  <Sun className="h-3.5 w-3.5" /> Light
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5" /> Dark
                </>
              )}
            </Button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main
        className={cn(
          'flex min-w-0 flex-1 flex-col bg-background',
          isFullViewportView ? 'overflow-hidden' : 'overflow-y-auto',
        )}
      >
        {isFullViewportView ? (
          <div className="flex h-full w-full min-h-0 flex-1 flex-col">
            {active === 'templates' && <TemplateStudioView />}
            {active === 'unibox' && <UniboxView />}
          </div>
        ) : (
          <div className="mx-auto w-full max-w-7xl px-6 py-6 lg:px-8">
            {active === 'dashboard' && <DashboardView />}
            {active === 'leads' && <LeadsListsView />}
            {active === 'senders' && <SendersWarmupView />}
            {active === 'campaigns' && <CampaignsView />}
            {active === 'suppression' && <SuppressionView />}
          </div>
        )}
      </main>
    </div>
  );
}
