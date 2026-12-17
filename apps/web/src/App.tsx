import { Brand } from './components/Brand';
import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Ban,
  FileCode2,
  Flame,
  Inbox,
  LayoutDashboard,
  Moon,
  RefreshCw,
  Rocket,
  Sun,
  Users,
} from 'lucide-react';
import { Badge, Button, Separator } from './components/ui';
import { SuppressionView } from './features/suppression/SuppressionView';
import { apiFetch, viewUser } from './lib/api';
import { useWorkspace } from './lib/store';
import { useTheme } from './lib/theme';
import { cn } from './lib/utils';
import { AccountsView } from './views/AccountsView';
import { CampaignsView } from './views/CampaignsView';
import { DashboardView } from './views/DashboardView';
import { QualifiedLeadsView } from './views/QualifiedLeadsView';
import { LeadsListsView } from './views/LeadsListsView';
import { SendersWarmupView } from './views/SendersWarmupView';
import { TemplateStudioView } from './views/TemplateStudioView';
import { UniboxView } from './views/UniboxView';

type NavKey =
  | 'dashboard'
  | 'lead'
  | 'leads'
  | 'senders'
  | 'templates'
  | 'campaigns'
  | 'unibox'
  | 'suppression'
  | 'accounts';

const groups: Partial<Record<NavKey,string>> = {
  dashboard: 'Overview', lead: 'Audience', senders: 'Outreach', accounts: 'Administration',
};

const NAV_ITEMS: Array<{
  key: NavKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: 'dashboard', label: 'Analytics', icon: LayoutDashboard },
  { key: 'lead', label: 'Qualified leads', icon: Users },
  { key: 'leads', label: 'Contacts & Lists', icon: Users },
  { key: 'senders', label: 'Senders & Warmup', icon: Flame },
  { key: 'templates', label: 'Template Studio', icon: FileCode2 },
  { key: 'campaigns', label: 'Campaigns', icon: Rocket },
  { key: 'unibox', label: 'Unibox Replies', icon: Inbox },
  { key: 'accounts', label: 'Accounts', icon: Users },
  { key: 'suppression', label: 'Suppression / DNC', icon: Ban },
];

export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const segment = location.pathname.split('/')[1] || 'dashboard';
  const active: NavKey = NAV_ITEMS.some(item => item.key === segment) ? segment as NavKey : 'dashboard';
  const pageName = NAV_ITEMS.find(item=>item.key===active)?.label ?? 'Workspace';
  React.useEffect(()=>{
    document.title = pageName + ' | ChimpMail';
    const pane=document.getElementById('workspace-content');
    pane?.scrollTo(0,0);
    pane?.focus({preventScroll:true});
  },[location.pathname,pageName]);
  const setActive = (key: NavKey) => navigate({pathname: key === 'dashboard' ? '/' : '/' + key, search: location.search});
  const [members, setMembers] = React.useState<Array<{ id: string; name: string; email: string; role: string; disabledAt?: string }>>([]);
  const [filterError, setFilterError] = React.useState(false);
  React.useEffect(() => {
    const abort = new AbortController();
    void apiFetch<typeof members>('/auth/members', {signal: abort.signal}).then(rows => {
      setMembers(rows.filter(m => m.role === 'executive'));
      setFilterError(false);
    }).catch(() => { if (!abort.signal.aborted) setFilterError(true); });
    return () => abort.abort();
  }, [active]);
  const { theme, toggleTheme } = useTheme();
  const { replies, campaigns, isRefreshing, lastRefreshedAt, refreshWorkspace } = useWorkspace();

  const [logoutError, setLogoutError] = React.useState(false);
  const signOut = async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
      window.location.reload();
    } catch {
      setLogoutError(true);
    }
  };

  const unreadReplies = replies.filter((r) => !r.isRead).length;
  const runningCampaigns = campaigns.filter((c) => c.status === 'running').length;
  const isFullViewportView = active === 'unibox' || active === 'templates';

  return (
    <div className="fixed inset-0 flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground font-sans md:flex-row">
      <header className="flex shrink-0 items-center gap-3 border-b bg-card px-4 py-3 md:hidden">
        <Brand />
        <select aria-label="Workspace navigation" value={active}
          className="h-10 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm"
          onChange={event => setActive(event.target.value as NavKey)}>
          {NAV_ITEMS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => void refreshWorkspace()}
          disabled={isRefreshing}
          title="Refresh workspace"
          aria-label="Refresh workspace"
        >
          <RefreshCw className={cn('h-4 w-4', isRefreshing && 'animate-spin')} />
        </Button>
        <Button variant="ghost" size="sm" onClick={() => void signOut()}>Sign out</Button>
      </header>
      {logoutError && <p role="alert" className="px-4 text-sm text-destructive md:hidden">Could not sign out.</p>}
      {/* Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-border bg-card md:flex">
        <div className="flex h-14 items-center justify-between px-4">
          <Brand />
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

        <nav aria-label="Workspace" className="min-h-0 flex-1 space-y-1 overscroll-contain overflow-y-auto p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.key;
            return (
              <React.Fragment key={item.key}>
              {groups[item.key] && <h2 className="px-3 pb-1 pt-4 text-xs font-medium text-muted-foreground">{groups[item.key]}</h2>}
              <Link
                aria-current={isActive?'page':undefined}
                to={{pathname:item.key==='dashboard'?'/':'/'+item.key,search:location.search}}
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
              </Link>
              </React.Fragment>
            );
          })}
        </nav>

        <Separator />

        <div className="p-3">
          <Button variant="ghost" size="sm" onClick={() => void signOut()} className="mt-2">
            Sign out
          </Button>
          {logoutError && <p role="alert" className="text-xs text-destructive">Could not sign out.</p>}
        </div>
      </aside>

      {/* Main Content */}
      <main id="workspace-content" tabIndex={-1} aria-label={pageName}
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col bg-background',
          isFullViewportView ? 'overflow-hidden' : 'overflow-y-auto overscroll-contain',
        )}
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b bg-card px-5 py-2 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            {active !== 'accounts' && active !== 'suppression' ? (
              <>
                <label htmlFor="executive-filter" className="font-medium">Executive</label>
                <select id="executive-filter" value={viewUser} className="h-9 max-w-full rounded-md border bg-background px-3"
                  onChange={e => {
                    const url = new URL(window.location.href);
                    if (e.target.value) url.searchParams.set('viewUser', e.target.value);
                    else url.searchParams.delete('viewUser');
                    window.location.assign(url.href);
                  }}>
                  <option value="">All users</option>
                  {viewUser && !members.some(m => m.id === viewUser) && <option value={viewUser}>Selected executive</option>}
                  {members.map(m => <option key={m.id} value={m.id}>{m.name} · {m.email}{m.disabledAt ? ' (disabled)' : ''}</option>)}
                </select>
                <span className="text-xs text-muted-foreground">
                  {filterError ? 'Could not load executives.' : !viewUser ? 'Workspace-wide view' :
                    active === 'lead' ? 'Marked by this executive' :
                    active === 'templates' || active === 'senders' ? 'Granted access · edits affect everyone using the resource' :
                    active === 'leads' ? 'Contacts and new imports belong to this executive' :
                    active === 'campaigns' ? 'New campaigns use only this executive’s contacts' :
                    'Campaigns owned by this executive'}
                </span>
              </>
            ) : (
              <span className="font-medium text-foreground">{pageName}</span>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            {lastRefreshedAt && (
              <span className="hidden text-xs text-muted-foreground sm:inline">
                Updated {lastRefreshedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => void refreshWorkspace()}
              disabled={isRefreshing}
              title="Refresh workspace data"
              aria-label="Refresh workspace data"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', isRefreshing && 'animate-spin')} />
              <span>{isRefreshing ? 'Refreshing...' : 'Refresh'}</span>
            </Button>
          </div>
        </div>
        {isFullViewportView ? (
          <div className="flex h-full w-full min-h-0 flex-1 flex-col">
            {active === 'templates' && <TemplateStudioView />}
            {active === 'unibox' && <UniboxView />}
          </div>
        ) : (
          <div className="mx-auto w-full max-w-7xl px-6 py-6 lg:px-8">
            {active === 'dashboard' && <DashboardView />}
            {active === 'lead' && <QualifiedLeadsView />}
            {active === 'leads' && <LeadsListsView />}
            {active === 'senders' && <SendersWarmupView />}
            {active === 'campaigns' && <CampaignsView key={location.pathname} />}
            {active === 'accounts' && <AccountsView />}
            {active === 'suppression' && <SuppressionView />}
          </div>
        )}
      </main>
    </div>
  );
}
