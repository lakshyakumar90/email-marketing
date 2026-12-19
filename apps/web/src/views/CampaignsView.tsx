import {SequencePanel,SequenceTabs} from '../components/SequencePanel';
import {OpenedList} from '../components/OpenedList';
import { DeliveryDetails } from '../components/DeliveryDetails';
import { MessageImport } from '../components/MessageImport';
import { CustomMessages, ready, SavedMessages, type Message } from '../components/CustomMessages';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Pause,
  Play,
  Plus,
  Rocket,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '../components/ui';
import { CampaignGrantsDialog } from './CampaignGrantsDialog';
import { apiFetch, viewUser } from '../lib/api';
import {
  mapCampaign, mapSender,
  loadWorkspaceContacts,
  useWorkspace, useListCounts,
  type CampaignRecord,
  type CampaignRecipientRecord,
  type LeadRecord,
} from '../lib/store';

function pct(part: number, total: number): string {
  if (!total) return '0.0%';
  return `${((part / total) * 100).toFixed(1)}%`;
}

function formatDelayLabel(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem === 0 ? `${mins} min` : `${mins}m ${rem}s`;
}

const DELAY_PRESETS = [
  { label: '5s', value: 5 },
  { label: '10s', value: 10 },
  { label: '15s', value: 15 },
  { label: '30s', value: 30 },
  { label: '1 min', value: 60 },
  { label: '2 min', value: 120 },
  { label: '5 min', value: 300 },
];

export function CampaignsView() {
  const {
    campaigns,
    setCampaigns, setSenders, setTemplates,
    templates,
    lists,
    senders,
    isLoading,
    updateCampaignStatus,
    updateCampaignDelay,
    enrollRecipientsInCampaign,
  } = useWorkspace();
  const [refreshing,setRefreshing]=useState(false);
  const [refreshNote,setRefreshNote]=useState('');
  const [revision,setRevision]=useState(0);
  async function refreshCampaigns(){
    if(refreshing)return;
    setRefreshing(true);
    setRefreshNote('');
    try {
      const [rows,accounts,designs]=await Promise.all([
        apiFetch<Record<string,unknown>[]>('/campaigns'),
        apiFetch<Parameters<typeof mapSender>[0][]>('/senders'),
        apiFetch<typeof templates>('/templates'),
      ]);
      setCampaigns(rows.map(mapCampaign));
      setSenders(accounts.map(mapSender));
      setTemplates(designs);
      setRevision(n=>n+1);
      setRefreshNote('Updated '+new Date().toLocaleTimeString());
    } catch {setRefreshNote('Refresh failed. Showing previous data.');}
    finally {setRefreshing(false);}
  }
  const refreshControl=<div className="flex items-center gap-2">
    <span role="status" className="text-xs text-muted-foreground">{refreshNote}</span>
    <Button type="button" size="sm" variant="outline" disabled={refreshing} onClick={refreshCampaigns}>{refreshing?'Refreshing…':'Refresh campaigns'}</Button>
  </div>;
  function queueNote(c:CampaignRecord){
    if(['completed','cancelled'].includes(c.status)) return null;
    if(c.enabledSenderCount===0) return <p className="mt-1 text-sm font-medium text-amber-700 dark:text-amber-400">
      No enabled sender. {c.senderIds.every(id=>senders.some(s=>s.id===id && !s.isActive)) && c.senderIds.length>0?'All assigned mailboxes are paused.':'Check sender access.'}{' '}
      <Link className="underline" to={'/senders'+scope} onClick={e=>e.stopPropagation()}>Manage senders</Link>
    </p>;
    if(c.status==='waiting_for_quota')return <p className="text-sm">Waiting for mailbox quota to reset.</p>;
    if(c.status==='needs_attention')return <p className="text-sm">Delivery blocked. Check recipient details.</p>;
    return null;
  }

  const [searchParams, setSearchParams] = useSearchParams();
  const selectedCampaignId = searchParams.get('campaign');
  const setSelectedCampaignId = (id: string | null) => setSearchParams({...viewUser?{viewUser}:{},...id?{campaign:id}:{}});
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Create Campaign Dialog
  const {pathname} = useLocation();
  const navigate = useNavigate();
  const mode = pathname.split('/')[2];
  const custom = mode === 'custom';
  const createOpen = pathname.endsWith('/new');
  const section: 'bulk' | 'custom' = custom ? 'custom' : 'bulk';
  const masterCounts = useListCounts(revision, undefined, section);
  const [sectionLists, setSectionLists] = useState(lists);
  useEffect(() => {
    const ctrl = new AbortController();
    void apiFetch<typeof lists>(`/lists?pool=${section}`, { signal: ctrl.signal }).then(
      (rows) => { if (!ctrl.signal.aborted) setSectionLists(rows); },
      () => {},
    );
    return () => ctrl.abort();
  }, [section, revision]);
  const audienceLists = section === 'bulk' ? lists : sectionLists;
  const scope = viewUser ? '?viewUser='+encodeURIComponent(viewUser) : '';
  const [saving,setSaving]=useState(false);
  const [saveError,setSaveError]=useState('');
  const [name, setName] = useState('');
  const [followTab,setFollowTab]=useState(false);
  const [messages,setMessages] = useState<Message[] | null>(custom ? [] : null);
  const [templateId, setTemplateId] = useState<string>(templates[0]?.id ?? '');
  const [audienceMode, setAudienceMode] = useState<string>(custom ? 'manual' : 'all');
  const liveEnrollment = !custom;
  const [selectedSenderIds, setSelectedSenderIds] = useState<string[]>(
    senders.filter((s) => s.isActive).map((s) => s.id),
  );
  const [senderSelectionInitialized, setSenderSelectionInitialized] = useState(senders.length > 0);
  const [trackOpens, setTrackOpens] = useState(true);
  const [trackClicks, setTrackClicks] = useState(true);
  const [enableHoneypot, setEnableHoneypot] = useState(true);
  const [minDelaySeconds, setMinDelaySeconds] = useState('5');

  // Detail View: Edit Campaign, Delay & Add Leads to Running/Draft Campaign
  const [customDelayInput, setCustomDelayInput] = useState('');
  const [delaySaved, setDelaySaved] = useState(false);
  const [editName, setEditName] = useState('');
  const [editTemplateId, setEditTemplateId] = useState('');
  const [editSenderIds, setEditSenderIds] = useState<string[]>([]);
  const [editTrackOpens, setEditTrackOpens] = useState(true);
  const [editTrackClicks, setEditTrackClicks] = useState(true);
  const [editEnableHoneypot, setEditEnableHoneypot] = useState(true);
  const [editSaving, setEditSaving] = useState(false);
  const [editSaved, setEditSaved] = useState('');
  const [editError, setEditError] = useState('');
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollLeadIds, setEnrollLeadIds] = useState<Set<string>>(new Set());
  const [enrollRawEmails, setEnrollRawEmails] = useState('');
  const [enrollCustomMessages, setEnrollCustomMessages] = useState<Message[]>([]);
  const [enrolling, setEnrolling] = useState(false);
  const [enrollError, setEnrollError] = useState('');

  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [contactsReady, setContactsReady] = useState(false);
  const [contactsError, setContactsError] = useState('');
  const manualAudience = custom && audienceMode === 'manual';
  const needsContacts = (createOpen && custom && !manualAudience) || enrollOpen;
  useEffect(() => {
    if (!needsContacts) {
      if (createOpen && custom && manualAudience) {
        setLeads([]);
        setContactsError('');
        setContactsReady(true);
      } else {
        setContactsReady(false);
      }
      return;
    }
    const controller = new AbortController();
    setContactsError('');
    setContactsReady(false);
    setLeads([]);
    const activePool: 'bulk' | 'custom' =
      enrollOpen && selectedCampaign ? (selectedCampaign.templateId ? 'bulk' : 'custom') : section;
    void loadWorkspaceContacts(controller.signal, audienceMode==='all'?undefined:audienceMode, activePool).then(items => {
      if (controller.signal.aborted) return;
      setLeads(items);
      setContactsReady(true);
    }, () => {
      if (!controller.signal.aborted) setContactsError('Could not load contacts. Reopen the dialog to retry.');
    });
    return () => controller.abort();
  }, [needsContacts,audienceMode,createOpen,custom,manualAudience]);

  const templateMap = useMemo(() => new Map(templates.map((t) => [t.id, t])), [templates]);
  const senderMap = useMemo(() => new Map(senders.map((s) => [s.id, s])), [senders]);
  const activeEmails=useMemo(()=>leads.filter(l=>l.status==='active').map(l=>l.email.toLowerCase()),[leads]);
  const allowed=useMemo(()=>new Set(activeEmails),[activeEmails]);
  const invalid=messages?.filter(m=>!ready(m) || (!trackOpens && (m.opened || m.remaining?.some(s=>s.opened))))??[];

  useEffect(() => {
    if (senderSelectionInitialized || !senders.length) return;
    setSelectedSenderIds(senders.filter(sender => sender.isActive).map(sender => sender.id));
    setSenderSelectionInitialized(true);
  }, [senders,senderSelectionInitialized]);

  useEffect(() => {
    if (!createOpen || !custom || manualAudience || !contactsReady) return;
    setMessages(previous => {
      if (!previous) return previous;
      const saved = new Map(previous.map(message => [message.email.toLowerCase(), message]));
      return activeEmails.map(email => saved.get(email) ?? { email, subject: '', body: '' });
    });
  }, [createOpen,custom,manualAudience,contactsReady,activeEmails]);

  const selectedCampaign = useMemo(
    () => campaigns.find((c) => c.id === selectedCampaignId) ?? null,
    [campaigns, selectedCampaignId],
  );

  // Campaign list sorting
  const [campaignSortBy, setCampaignSortBy] = useState<'name' | 'status' | 'delay' | 'sent' | 'openRate' | 'clickRate' | 'replyRate' | 'unsub' | null>(null);
  const [campaignSortDir, setCampaignSortDir] = useState<'asc' | 'desc'>('desc');
  const toggleCampaignSort = (col: NonNullable<typeof campaignSortBy>) => {
    if (campaignSortBy === col) {
      setCampaignSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setCampaignSortBy(col);
      setCampaignSortDir(col === 'name' || col === 'status' ? 'asc' : 'desc');
    }
  };

  // Detail View: Server-cursor-paginated recipients + filters + column sorting
  const [recipientSearch, setRecipientSearch] = useState('');
  const [recipientStatusFilter, setRecipientStatusFilter] = useState('all');
  const [recipientPageSize, setRecipientPageSize] = useState(50);
  const [recipientCursorStack, setRecipientCursorStack] = useState<Array<string | null>>([null]);
  const [recipientNextCursor, setRecipientNextCursor] = useState<string | null>(null);
  const [recipientHasMore, setRecipientHasMore] = useState(false);
  const [recipientRows, setRecipientRows] = useState<CampaignRecipientRecord[]>([]);
  const [recipientsLoading, setRecipientsLoading] = useState(false);
  const [recipientsError, setRecipientsError] = useState('');
  const [recipientSortBy, setRecipientSortBy] = useState<'recipient' | 'company' | 'sender' | 'status' | 'opens' | 'clicks' | 'filtered' | 'sentAt' | null>(null);
  const [recipientSortDir, setRecipientSortDir] = useState<'asc' | 'desc'>('asc');
  const [verifyingRecipients, setVerifyingRecipients] = useState(false);
  const [verifyRecipientsNote, setVerifyRecipientsNote] = useState('');
  const [retryingId, setRetryingId] = useState<string | null>(null);

  async function resendFailed(rec: CampaignRecipientRecord) {
    if (!selectedCampaign || retryingId || rec.status !== 'failed') return;
    if (!window.confirm(`Queue another attempt for ${rec.leadEmail}? Check the sender and resolve any limits or policy issues first. MailForge will apply the usual verification and sending limits.`)) return;
    setRetryingId(rec.id);
    setVerifyRecipientsNote('');
    try {
      const result = await apiFetch<{ paused: boolean }>(`/campaigns/${selectedCampaign.id}/retry-failed`, {
        method: 'POST', body: JSON.stringify({ recipientId: rec.id }),
      });
      setVerifyRecipientsNote(result.paused
        ? `${rec.leadEmail} queued. Resume the campaign to send.`
        : `${rec.leadEmail} queued for verification and resend.`);
      setRevision(r => r + 1);
      await refreshCampaigns();
    } catch (error) {
      setVerifyRecipientsNote(error instanceof Error && error.message.startsWith('API 400')
        ? 'Resend blocked. Check the campaign, contact status and suppression list.'
        : 'Could not confirm the resend. Refresh the recipient list before trying again.');
    } finally {
      setRetryingId(null);
    }
  }

  const handleVerifyCampaignRecipients = async () => {
    if (!selectedCampaign || verifyingRecipients) return;
    setVerifyingRecipients(true);
    setVerifyRecipientsNote('Verifying queued recipients...');
    let cursor: string | undefined;
    let totalChecked = 0;
    let totalValid = 0;
    let totalInvalid = 0;
    try {
      do {
        const res = await apiFetch<{
          checked: number;
          valid: number;
          invalid: number;
          nextCursor: string | null;
          hasMore: boolean;
        }>(`/campaigns/${selectedCampaign.id}/verify-recipients`, {
          method: 'POST',
          body: JSON.stringify({ ...(cursor ? { cursor } : {}), limit: 25 }),
        });
        totalChecked += res.checked;
        totalValid += res.valid;
        totalInvalid += res.invalid;
        setVerifyRecipientsNote(
          `Verified ${totalChecked} queued recipient(s): ${totalValid} valid, ${totalInvalid} invalid/skipped${res.hasMore ? '…' : '.'}`,
        );
        cursor = res.hasMore && res.nextCursor ? res.nextCursor : undefined;
      } while (cursor);
      setRevision((r) => r + 1);
      await refreshCampaigns();
    } catch {
      setVerifyRecipientsNote('Could not verify recipients. Please retry.');
    } finally {
      setVerifyingRecipients(false);
    }
  };

  const toggleRecipientSort = (col: NonNullable<typeof recipientSortBy>) => {
    if (recipientSortBy === col) {
      setRecipientSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setRecipientSortBy(col);
      setRecipientSortDir(col === 'opens' || col === 'clicks' || col === 'filtered' || col === 'sentAt' ? 'desc' : 'asc');
    }
  };

  const currentRecipientCursor = recipientCursorStack[recipientCursorStack.length - 1] ?? null;

  useEffect(() => {
    setRecipientCursorStack([null]);
    setVerifyRecipientsNote('');
    setRecipientSearch('');
    setRecipientStatusFilter('all');
    setRecipientSortBy(null);
  }, [selectedCampaignId]);

  useEffect(() => {
    if (!selectedCampaignId) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setRecipientsLoading(true);
      setRecipientsError('');
      const params = new URLSearchParams({ limit: String(recipientPageSize) });
      if (currentRecipientCursor) params.set('cursor', currentRecipientCursor);
      if (recipientStatusFilter !== 'all') params.set('status', recipientStatusFilter);
      if (recipientSearch.trim()) params.set('search', recipientSearch.trim());

      void apiFetch<{ items: Array<Record<string, unknown>>; nextCursor: string | null; hasMore: boolean }>(
        `/campaigns/${selectedCampaignId}/recipients?${params.toString()}`,
        { signal: controller.signal },
      )
        .then((res) => {
          if (controller.signal.aborted) return;
          setRecipientRows(
            res.items.map((item) => ({
              waitReason: String(item.waitReason ?? ''),
              nextAttemptAt: String(item.nextAttemptAt ?? ''),
              scheduledSendAt: String(item.scheduledSendAt ?? ''),
              openCount: Number(item.openCount ?? 0),
              clickCount: Number(item.clickCount ?? 0),
              filteredCount: Number(item.filteredCount ?? 0),
              id: String(item.id),
              leadEmail: String(item.email ?? ''),
              leadName: String(item.firstName ?? ''),
              company: String(item.company ?? ''),
              senderEmail: String(item.senderEmail ?? ''),
              status: String(item.status) as CampaignRecipientRecord['status'],
              errorMessage: item.errorMessage ? String(item.errorMessage) : undefined,
              sentAt: item.sentAt ? String(item.sentAt) : null,
            })),
          );
          setRecipientNextCursor(res.nextCursor);
          setRecipientHasMore(res.hasMore);
        })
        .catch(() => {
          if (!controller.signal.aborted) setRecipientsError('Could not load recipients.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setRecipientsLoading(false);
        });
    }, recipientSearch.trim() ? 200 : 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [selectedCampaignId, currentRecipientCursor, recipientPageSize, recipientStatusFilter, recipientSearch, revision]);

  const sortedRecipients = useMemo(() => {
    const base = recipientRows;
    if (!recipientSortBy) return base;
    const dir = recipientSortDir === 'asc' ? 1 : -1;
    return [...base].sort((a, b) => {
      switch (recipientSortBy) {
        case 'recipient':
          return (a.leadName || a.leadEmail).localeCompare(b.leadName || b.leadEmail) * dir;
        case 'company':
          return (a.company || '').localeCompare(b.company || '') * dir;
        case 'sender':
          return (a.senderEmail || '').localeCompare(b.senderEmail || '') * dir;
        case 'status':
          return a.status.localeCompare(b.status) * dir;
        case 'opens':
          return ((a.openCount ?? 0) - (b.openCount ?? 0)) * dir;
        case 'clicks':
          return ((a.clickCount ?? 0) - (b.clickCount ?? 0)) * dir;
        case 'filtered':
          return ((a.filteredCount ?? 0) - (b.filteredCount ?? 0)) * dir;
        case 'sentAt': {
          const at = a.sentAt ? Date.parse(a.sentAt) : 0;
          const bt = b.sentAt ? Date.parse(b.sentAt) : 0;
          return (at - bt) * dir;
        }
      }
    });
  }, [recipientRows, recipientSortBy, recipientSortDir]);

  const filteredCampaigns = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = campaigns.filter((c) => {
      if(!!c.followParent!==followTab)return false;
      if(mode==='bulk' && !c.templateId || custom && c.templateId)return false;
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      const tplName = templateMap.get(c.templateId)?.name ?? '';
      return (
        c.name.toLowerCase().includes(q) ||
        c.status.toLowerCase().includes(q) ||
        tplName.toLowerCase().includes(q)
      );
    });
    if (!campaignSortBy) return list;
    const dir = campaignSortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const rate = (n: number, d: number) => (d ? n / d : 0);
      switch (campaignSortBy) {
        case 'name':
          return a.name.localeCompare(b.name) * dir;
        case 'status':
          return a.status.localeCompare(b.status) * dir;
        case 'delay':
          return (a.minDelaySeconds - b.minDelaySeconds) * dir;
        case 'sent':
          return (a.sentCount - b.sentCount) * dir;
        case 'openRate':
          return (rate(a.humanOpenCount, a.sentCount) - rate(b.humanOpenCount, b.sentCount)) * dir;
        case 'clickRate':
          return (rate(a.humanClickCount, a.sentCount) - rate(b.humanClickCount, b.sentCount)) * dir;
        case 'replyRate':
          return (rate(a.replyCount, a.sentCount) - rate(b.replyCount, b.sentCount)) * dir;
        case 'unsub':
          return (a.unsubscribeCount - b.unsubscribeCount) * dir;
      }
    });
  }, [campaigns, search, statusFilter, templateMap, followTab, mode, custom, campaignSortBy, campaignSortDir]);

  const toggleSender = (id: string) => {
    setSelectedSenderIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleAudienceChange = (next: string) => {
    const hasDraftContent = messages?.some(message => message.subject.trim() || message.body.trim() || message.follow?.trim() || message.remaining?.some(step => step.body.trim()));
    if (next !== audienceMode && hasDraftContent &&
      !window.confirm('Switching audiences clears the current messages. Continue?')) return;
    if (custom && next !== audienceMode) { setMessages([]); setContactsReady(false); }
    setAudienceMode(next);
  };

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || (messages ? !messages.length : !templateId) || selectedSenderIds.length === 0) return;

    if(saving || invalid.length || (messages?.length ?? 0)>10000)return;
    setSaving(true);
    setSaveError('');
    const fixed = messages && (manualAudience || messages.some(m=>!allowed.has(m.email)));
    const targetAllLeads = audienceMode === 'all' || !!fixed;
    const listIds = targetAllLeads ? [] : [audienceMode];
    const delay = Math.max(5, Number(minDelaySeconds) || 5);

    try {
      const saved = await apiFetch<{ id: string; status: string; createdAt: string }>('/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          ...(messages ? { messages } : { templateId }),
          targetAllLeads,
          audienceMode: fixed ? 'manual' : !messages && liveEnrollment ? 'live' : 'snapshot',
          listIds,
          senderIds: selectedSenderIds,
          trackOpens,
          trackClicks,
          enableHoneypot,
          minDelaySeconds: delay,
        }),
      });
      setCampaigns(prev=>[mapCampaign(saved),...prev]);
      navigate('/campaigns/'+section+'?campaign='+saved.id+(viewUser?'&viewUser='+encodeURIComponent(viewUser):''));
    } catch {
      setSaveError('Could not save. Check the audience, message fields and sender selection before retrying.');
    } finally {setSaving(false);}
  };

  const [deleteTarget, setDeleteTarget] = useState<CampaignRecord | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const handleDeleteCampaign = async (c: CampaignRecord) => {
    try {
      await apiFetch(`/campaigns/${c.id}`, { method: 'DELETE' });
      setCampaigns((prev) => prev.filter((item) => item.id !== c.id));
      if (selectedCampaignId === c.id) setSelectedCampaignId(null);
      setDeleteTarget(null);
    } catch {
      setDeleteError('Could not delete campaign. Please retry.');
    }
  };

  const openCampaignDetail = (c: CampaignRecord) => {
    setSelectedCampaignId(c.id);
    setCustomDelayInput(String(c.minDelaySeconds));
  };

  useEffect(() => {
    if (!selectedCampaign) return;
    setEditName(selectedCampaign.name);
    setEditTemplateId(selectedCampaign.templateId ?? '');
    setEditSenderIds(selectedCampaign.senderIds);
    setEditTrackOpens(selectedCampaign.trackOpens);
    setEditTrackClicks(selectedCampaign.trackClicks);
    setEditEnableHoneypot(selectedCampaign.enableHoneypot);
    setEditSaved('');
    setEditError('');
  }, [selectedCampaign?.id]);

  const handleSaveCampaignSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCampaign || editSaving) return;
    if (!editName.trim()) {
      setEditError('Campaign name is required.');
      return;
    }
    if (editSenderIds.length === 0) {
      setEditError('Select at least one sender account.');
      return;
    }
    setEditSaving(true);
    setEditError('');
    setEditSaved('');
    try {
      await apiFetch(`/campaigns/${selectedCampaign.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          ...(selectedCampaign.templateId && editTemplateId ? { templateId: editTemplateId } : {}),
          senderIds: editSenderIds,
          trackOpens: editTrackOpens,
          trackClicks: editTrackClicks,
          enableHoneypot: editEnableHoneypot,
        }),
      });
      setCampaigns((prev) =>
        prev.map((c) =>
          c.id === selectedCampaign.id
            ? {
                ...c,
                name: editName.trim(),
                templateId: selectedCampaign.templateId && editTemplateId ? editTemplateId : c.templateId,
                senderIds: editSenderIds,
                trackOpens: editTrackOpens,
                trackClicks: editTrackClicks,
                enableHoneypot: editEnableHoneypot,
              }
            : c,
        ),
      );
      setEditSaved('Campaign updated');
      setRevision((r) => r + 1);
    } catch {
      setEditError('Could not save campaign settings. Check your selections and retry.');
    } finally {
      setEditSaving(false);
    }
  };

  const handleApplyDelay = (seconds: number) => {
    if (!selectedCampaign) return;
    const safe = Math.max(5, Math.round(seconds));
    updateCampaignDelay(selectedCampaign.id, safe);
    setCustomDelayInput(String(safe));
    setDelaySaved(true);
    setTimeout(() => setDelaySaved(false), 1600);
  };

  const handleEnrollRecipients = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCampaign || enrolling) return;

    setEnrolling(true);
    setEnrollError('');
    try {
      let res: {
        enrolled: number;
        skipped: number;
        rejected?: number;
        rejectedDetails?: Array<{ email: string; reason: string }>;
      };
      if (!selectedCampaign.templateId) {
        if (enrollCustomMessages.length === 0 || enrollCustomMessages.some((m) => !ready(m))) {
          setEnrollError('Complete each recipient email, subject, and message body.');
          return;
        }
        res = await apiFetch<typeof res>(`/campaigns/${selectedCampaign.id}/recipients`, {
          method: 'POST',
          body: JSON.stringify({ messages: enrollCustomMessages }),
        });
        if (res.enrolled > 0) setEnrollCustomMessages([]);
      } else {
        const parsedEmails = enrollRawEmails
          .split(/[\n,;]+/)
          .map((s) => s.trim().toLowerCase())
          .filter((s) => s.includes('@'));
        const leadIds = Array.from(enrollLeadIds);
        if (leadIds.length === 0 && parsedEmails.length === 0) {
          setEnrollError('Select at least one lead or paste valid email addresses.');
          return;
        }
        res = await apiFetch<typeof res>(`/campaigns/${selectedCampaign.id}/recipients`, {
          method: 'POST',
          body: JSON.stringify({ leadIds, emails: parsedEmails }),
        });
        if (res.enrolled > 0) {
          setEnrollLeadIds(new Set());
          setEnrollRawEmails('');
        }
      }
      const rejectedCount = res.rejected ?? 0;
      const sample = (res.rejectedDetails ?? [])
        .slice(0, 3)
        .map((d) => `${d.email} (${d.reason})`)
        .join(', ');
      if (res.enrolled === 0 && rejectedCount > 0) {
        setEnrollError(`All ${rejectedCount} address(es) failed MX/mailbox verification: ${sample}`);
        return;
      }
      if (rejectedCount > 0) {
        setVerifyRecipientsNote(
          `Enrolled ${res.enrolled} verified recipient(s); ${rejectedCount} invalid address(es) blocked${sample ? `: ${sample}` : '.'}`,
        );
      } else {
        setVerifyRecipientsNote(`Enrolled ${res.enrolled} verified recipient(s).`);
      }
      setEnrollOpen(false);
      setRevision((r) => r + 1);
      await refreshCampaigns();
    } catch {
      setEnrollError('Could not enroll recipients. Verify email addresses and retry.');
    } finally {
      setEnrolling(false);
    }
  };

  // Full Campaign Detail View
  if (selectedCampaign) {
    const tpl = templateMap.get(selectedCampaign.templateId);
    const campaignSenders = selectedCampaign.senderIds
      .map((id) => senderMap.get(id))
      .filter(Boolean);
    const enrolledEmailSet = new Set(
      selectedCampaign.recipients.map((r) => r.leadEmail.toLowerCase()),
    );
    const availableLeadsToAdd = leads.filter(
      (l) => l.status === 'active' && !enrolledEmailSet.has(l.email.toLowerCase()),
    );

    return (
      <div className="space-y-6">
        {/* Top Bar */}
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Button variant="outline" size="icon-sm" onClick={() => setSelectedCampaignId(null)}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="max-w-[48rem] truncate text-xl font-bold tracking-tight text-foreground">
                  {selectedCampaign.name}
                </h1>
                <Badge
                  variant={
                    selectedCampaign.status === 'running'
                      ? 'success'
                      : selectedCampaign.status === 'paused'
                        ? 'warning'
                        : selectedCampaign.status === 'cancelled'
                          ? 'destructive'
                          : 'secondary'
                  }
                >
                  {selectedCampaign.status}
                </Badge>
                <Badge variant="outline" className="gap-1">
                  <Clock className="h-3 w-3" /> Delay: {formatDelayLabel(selectedCampaign.minDelaySeconds)}
                </Badge>
              </div>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Created {selectedCampaign.createdAt}
                {selectedCampaign.startedAt ? ` · Started ${selectedCampaign.startedAt}` : ''} ·
                {tpl?.name ?? 'Custom messages'} · {selectedCampaign.audienceMode==='live'?'Continuous enrollment':'Fixed audience'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2 xl:max-w-[32rem]">
            {refreshControl}
            {selectedCampaign.audienceMode==='live' && selectedCampaign.templateId && ['running','waiting_for_quota','needs_attention','paused'].includes(selectedCampaign.status) &&
              <Button variant="outline" size="sm" onClick={()=>updateCampaignStatus(selectedCampaign.id,'completed')}>Mark complete</Button>}
            {!['completed','cancelled'].includes(selectedCampaign.status) && (
              <Button variant="outline" size="sm" onClick={() => {
                setEnrollError('');
                setEnrollOpen(true);
              }}>
                <UserPlus className="h-4 w-4" /> {selectedCampaign.templateId ? 'Add Leads / Emails' : 'Add Custom Recipients'}
              </Button>
            )}
            {(['running', 'waiting_for_quota', 'needs_attention'].includes(selectedCampaign.status)) && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => updateCampaignStatus(selectedCampaign.id, 'paused')}
              >
                <Pause className="h-4 w-4" /> Pause
              </Button>
            )}
            {(selectedCampaign.status === 'paused' || selectedCampaign.status === 'draft') && (
              <Button
                size="sm"
                onClick={() => updateCampaignStatus(selectedCampaign.id, 'running')}
              >
                <Play className="h-4 w-4" /> {selectedCampaign.status==='draft'?'Launch':'Resume'}
              </Button>
            )}
            {selectedCampaign.status !== 'cancelled' && selectedCampaign.status !== 'completed' && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => updateCampaignStatus(selectedCampaign.id, 'cancelled')}
              >
                <Ban className="h-4 w-4" /> Cancel
              </Button>
            )}
          </div>
        </div>

        <section aria-label="Delivery status" className="rounded-lg border p-3 text-sm">
          <DeliveryDetails key={selectedCampaign.id} campaign={selectedCampaign} refresh={refreshCampaigns}
            enabled={selectedCampaign.enabledSenderCount ?? campaignSenders.filter(s=>s?.isActive).length} />
          {queueNote(selectedCampaign)}
        </section>
        {/* Campaign KPI Summary */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <Card>
            <CardHeader className="pb-1">
              <CardDescription>Sent</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{selectedCampaign.sentCount}</div>
              <p className="text-xs text-muted-foreground">
                {selectedCampaign.bounceCount} bounced · {selectedCampaign.unsubscribeCount} unsub
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1">
              <CardDescription>Human Open Rate</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                {pct(selectedCampaign.humanOpenCount, selectedCampaign.sentCount)}
              </div>
              <p className="text-xs text-muted-foreground">
                {selectedCampaign.humanOpenCount} unique human opens � {selectedCampaign.totalHumanOpenCount ?? 0} total
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1">
              <CardDescription>Human Click Rate</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {pct(selectedCampaign.humanClickCount, selectedCampaign.sentCount)}
              </div>
              <p className="text-xs text-muted-foreground">
                {selectedCampaign.humanClickCount} unique human clicks � {selectedCampaign.totalHumanClickCount ?? 0} total
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1">
              <CardDescription>Reply Rate</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {pct(selectedCampaign.replyCount, selectedCampaign.sentCount)}
              </div>
              <p className="text-xs text-muted-foreground">{selectedCampaign.replyCount} replies</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1">
              <CardDescription>Bots Filtered</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-amber-600 dark:text-amber-400">
                {selectedCampaign.botOpenCount + selectedCampaign.botClickCount}
              </div>
              <p className="text-xs text-muted-foreground">
                {selectedCampaign.botOpenCount} opens · {selectedCampaign.botClickCount} clicks
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Campaign Detail Tabs */}
        {!selectedCampaign.templateId && <><SavedMessages key={"saved"+revision} id={selectedCampaign.id}/><SequencePanel key={"sequence"+revision} id={selectedCampaign.id}/></>}
        <OpenedList />
        <Tabs defaultValue="recipients" className="space-y-4">
          <TabsList>
            <TabsTrigger value="recipients">
              <Users className="h-3.5 w-3.5" /> Recipients ({selectedCampaign.recipients.length})
            </TabsTrigger>
            <TabsTrigger value="config">
              <ShieldCheck className="h-3.5 w-3.5" /> Edit Campaign, Delay &amp; Senders
            </TabsTrigger>
            <TabsTrigger value="template">
              <Eye className="h-3.5 w-3.5" /> Email Content
            </TabsTrigger>
          </TabsList>

          <TabsContent value="recipients" className="space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={recipientSearch}
                  onChange={(e) => {
                    setRecipientSearch(e.target.value);
                    setRecipientCursorStack([null]);
                  }}
                  placeholder="Search recipient email, name, company, or sender..."
                  className="h-9 pl-9"
                />
              </div>
              <div className="w-44">
                <Select
                  value={recipientStatusFilter}
                  onValueChange={(v) => {
                    setRecipientStatusFilter(v);
                    setRecipientCursorStack([null]);
                  }}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="All Statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Statuses</SelectItem>
                    <SelectItem value="sent">Sent</SelectItem>
                    <SelectItem value="delivered">Delivered</SelectItem>
                    <SelectItem value="opened">Opened</SelectItem>
                    <SelectItem value="clicked">Clicked</SelectItem>
                    <SelectItem value="replied">Replied</SelectItem>
                    <SelectItem value="unsubscribed">Unsubscribed</SelectItem>
                    <SelectItem value="bounced">Bounced</SelectItem>
                    <SelectItem value="queued">Queued</SelectItem>
                    <SelectItem value="skipped">Skipped</SelectItem>
                    <SelectItem value="failed">Failed</SelectItem>
                    <SelectItem value="needs_review">Needs Review</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="w-28">
                <Select
                  value={String(recipientPageSize)}
                  onValueChange={(v) => {
                    setRecipientPageSize(Number(v));
                    setRecipientCursorStack([null]);
                  }}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="25">25 / page</SelectItem>
                    <SelectItem value="50">50 / page</SelectItem>
                    <SelectItem value="100">100 / page</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={verifyingRecipients}
                onClick={() => void handleVerifyCampaignRecipients()}
              >
                <ShieldCheck className="h-4 w-4" />
                {verifyingRecipients ? 'Verifying…' : 'Verify Mailing List'}
              </Button>
            </div>
            {verifyRecipientsNote && (
              <p role="status" className="text-xs text-muted-foreground">{verifyRecipientsNote}</p>
            )}
            {recipientsError && <p role="alert" className="text-sm text-destructive">{recipientsError}</p>}
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {(
                        [
                          ['recipient', 'Recipient'],
                          ['company', 'Company'],
                          ['sender', 'Assigned Sender'],
                          ['status', 'Status'],
                          ['opens', 'Opens'],
                          ['clicks', 'Clicks'],
                          ['filtered', 'Filtered events'],
                          ['sentAt', 'Sent At'],
                        ] as const
                      ).map(([col, label]) => {
                        const active = recipientSortBy === col;
                        return (
                          <TableHead key={col}>
                            <button
                              type="button"
                              onClick={() => toggleRecipientSort(col)}
                              className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                            >
                              {label}
                              {active ? (
                                recipientSortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />
                              ) : (
                                <ArrowUpDown className="h-3 w-3 opacity-40" />
                              )}
                            </button>
                          </TableHead>
                        );
                      })}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {recipientsLoading ? (
                      Array.from({ length: 6 }).map((_, idx) => (
                        <TableRow key={idx}>
                          <TableCell colSpan={8} className="py-3">
                            <Skeleton className="h-7 w-full" />
                          </TableCell>
                        </TableRow>
                      ))
                    ) : sortedRecipients.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="py-10 text-center text-muted-foreground">
                          {recipientSearch || recipientStatusFilter !== 'all'
                            ? 'No recipients match your filters.'
                            : 'No recipients queued yet.'}
                        </TableCell>
                      </TableRow>
                    ) : (
                      sortedRecipients.map((rec) => (
                        <TableRow key={rec.id}>
                          <TableCell>
                            <div className="font-medium">{rec.leadName}</div>
                            <div className="text-xs text-muted-foreground">{rec.leadEmail}</div>
                          </TableCell>
                          <TableCell>{rec.company}</TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {rec.senderEmail}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge
                                variant={
                                  rec.status === 'replied'
                                    ? 'success'
                                    : rec.status === 'clicked' || rec.status === 'opened' || rec.status === 'delivered'
                                      ? 'info'
                                      : rec.status === 'bounced' || rec.status === 'unsubscribed' || rec.status === 'failed'
                                        ? 'destructive'
                                        : rec.status === 'skipped' || rec.status === 'needs_review'
                                          ? 'warning'
                                          : rec.status === 'queued'
                                            ? 'outline'
                                            : 'secondary'
                                }
                              >
                                {rec.status.replace(/_/g, ' ')}
                              </Badge>
                              {rec.errorMessage && rec.status !== 'queued' && (
                                <span className="max-w-sm whitespace-normal break-words text-xs text-muted-foreground" title={rec.errorMessage}>
                                  {rec.errorMessage === 'SMTP rejected the submission (550)'
                                    ? 'SMTP 550 · Submission rejected. The server reason was not saved.'
                                    : rec.errorMessage}
                                </span>
                              )}
                              {rec.status === 'failed' && !rec.sentAt &&
                                (['running', 'paused', 'waiting_for_quota', 'needs_attention'].includes(selectedCampaign.status) ||
                                  (selectedCampaign.status === 'completed' && selectedCampaign.audienceMode === 'snapshot')) && (
                                <Button type="button" size="sm" variant="outline" disabled={retryingId !== null}
                                  aria-label={`Resend to ${rec.leadEmail}`} onClick={() => void resendFailed(rec)}>
                                  {retryingId === rec.id ? 'Queuing…' : 'Resend'}
                                </Button>
                              )}
                              {rec.status==='queued' && <span className="text-xs text-muted-foreground">
                                {selectedCampaign.status==='paused'?'Campaign paused':selectedCampaign.enabledSenderCount===0?'No enabled sender':
                                  ({sender_unavailable:selectedCampaign.followParent?'Original sender or inbox sync unavailable':'Sender unavailable',
                                    template_unavailable:'Template unavailable',mailbox_quota:'Mailbox quota reached',smtp_retry:'Temporary mail provider error'} as Record<string,string>)[rec.waitReason??''] ??
                                  (rec.scheduledSendAt && Date.parse(rec.scheduledSendAt)>Date.now()?'Scheduled':'Waiting for dispatch')}
                                {selectedCampaign.status!=='paused' && (rec.nextAttemptAt || rec.scheduledSendAt) && Date.parse(rec.nextAttemptAt || rec.scheduledSendAt!)>Date.now() &&
                                  ' · Next attempt '+new Date(rec.nextAttemptAt || rec.scheduledSendAt!).toLocaleString()}
                              </span>}

                            </div>
                          </TableCell>
                          <TableCell>{rec.openCount ?? 0}</TableCell><TableCell>{rec.clickCount ?? 0}</TableCell><TableCell>{rec.filteredCount ?? 0}</TableCell><TableCell className="text-xs text-muted-foreground">
                            {rec.sentAt
                              ? new Date(rec.sentAt).toLocaleString()
                              : rec.status === 'queued'
                                ? 'Queued'
                                : rec.status.replace(/_/g, ' ')}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                Page {recipientCursorStack.length} · Showing {sortedRecipients.length} recipient{sortedRecipients.length === 1 ? '' : 's'}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={recipientCursorStack.length <= 1 || recipientsLoading}
                  onClick={() => setRecipientCursorStack((s) => (s.length > 1 ? s.slice(0, -1) : s))}
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Previous
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!recipientHasMore || !recipientNextCursor || recipientsLoading}
                  onClick={() => {
                    if (recipientNextCursor) setRecipientCursorStack((s) => [...s, recipientNextCursor]);
                  }}
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="config">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {/* Editable Campaign Settings Card */}
              <Card>
                <CardHeader>
                  <CardTitle>Edit Campaign Settings</CardTitle>
                  <CardDescription>
                    Update campaign name, template, tracking, and sending accounts (even while running).
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleSaveCampaignSettings} className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="edit-camp-name">Campaign Name</Label>
                      <Input
                        id="edit-camp-name"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder="Campaign name"
                      />
                    </div>
                    {selectedCampaign.templateId && (
                      <div className="space-y-1.5">
                        <Label>Email Template</Label>
                        <Select value={editTemplateId} onValueChange={setEditTemplateId}>
                          <SelectTrigger>
                            <SelectValue placeholder="Select template" />
                          </SelectTrigger>
                          <SelectContent>
                            {templates.map((t) => (
                              <SelectItem key={t.id} value={t.id}>
                                {t.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
                      <div className="flex items-center justify-between">
                        <Label htmlFor="edit-track-opens" className="cursor-pointer">Track Opens</Label>
                        <Switch id="edit-track-opens" checked={editTrackOpens} onCheckedChange={setEditTrackOpens} />
                      </div>
                      <div className="flex items-center justify-between">
                        <Label htmlFor="edit-track-clicks" className="cursor-pointer">Track Clicks</Label>
                        <Switch id="edit-track-clicks" checked={editTrackClicks} onCheckedChange={setEditTrackClicks} />
                      </div>
                      <div className="flex items-center justify-between">
                        <Label htmlFor="edit-honeypot" className="cursor-pointer">Honeypot Bot Filter</Label>
                        <Switch id="edit-honeypot" checked={editEnableHoneypot} onCheckedChange={setEditEnableHoneypot} />
                      </div>
                    </div>
                    {editError && <p role="alert" className="text-xs text-destructive">{editError}</p>}
                    {editSaved && <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">{editSaved}</p>}
                    <Button type="submit" disabled={editSaving}>
                      {editSaving ? 'Saving...' : 'Save Campaign Changes'}
                    </Button>
                  </form>
                </CardContent>
              </Card>

              {/* Editable Send Delay Card */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Clock className="h-4 w-4" /> Delay Between Emails
                  </CardTitle>
                  <CardDescription>
                    Adjust spacing between outgoing emails at any time (even while running).
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex flex-wrap gap-2">
                    {DELAY_PRESETS.map((preset) => (
                      <Button
                        key={preset.value}
                        type="button"
                        size="sm"
                        variant={
                          selectedCampaign.minDelaySeconds === preset.value
                            ? 'default'
                            : 'outline'
                        }
                        onClick={() => handleApplyDelay(preset.value)}
                      >
                        {preset.label}
                      </Button>
                    ))}
                  </div>

                  <div className="flex items-end gap-2 pt-1">
                    <div className="flex-1 space-y-1.5">
                      <Label htmlFor="edit-delay-sec" className="text-xs text-muted-foreground">
                        Custom Delay (seconds)
                      </Label>
                      <Input
                        id="edit-delay-sec"
                        type="text"
                        inputMode="numeric"
                        value={customDelayInput}
                        onChange={(e) =>
                          setCustomDelayInput(e.target.value.replace(/[^0-9]/g, ''))
                        }
                        placeholder="e.g. 45"
                      />
                    </div>
                    <Button
                      type="button"
                      onClick={() => handleApplyDelay(Number(customDelayInput) || 10)}
                    >
                      {delaySaved ? (
                        <>
                          <Check className="h-4 w-4" /> Saved
                        </>
                      ) : (
                        'Update Delay'
                      )}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <Card className="md:col-span-2">
                <CardHeader>
                  <CardTitle>Sending Pool ({editSenderIds.length})</CardTitle>
                  <CardDescription>
                    Select which senders rotate on this campaign. Click &ldquo;Save Campaign Changes&rdquo; above to apply.
                  </CardDescription>
                </CardHeader>
                <CardContent className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {senders.map((snd) => {
                    const checked = editSenderIds.includes(snd.id);
                    return (
                      <label
                        key={snd.id}
                        className="flex cursor-pointer items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm hover:bg-muted/50"
                      >
                        <span className="flex items-center gap-2.5">
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(next) => {
                              setEditSenderIds((prev) =>
                                next ? [...prev, snd.id] : prev.filter((id) => id !== snd.id),
                              );
                            }}
                          />
                          <span>
                            <span className="block font-medium">{snd.fromName}</span>
                            <span className="block text-xs text-muted-foreground">{snd.fromEmail}</span>
                          </span>
                        </span>
                        <div className="flex items-center gap-1.5">
                          {!snd.isActive && <Badge variant="warning" className="text-[10px]">Inactive</Badge>}
                          <Badge variant="secondary" className="uppercase text-[10px]">
                            {snd.provider}
                          </Badge>
                        </div>
                      </label>
                    );
                  })}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="template">
            <Card>
              <CardHeader>
                <CardTitle>{tpl?.name ?? 'Template'}</CardTitle>
                <CardDescription>Subject: {tpl?.subject ?? '—'}</CardDescription>
              </CardHeader>
              <CardContent>
                <div
                  className="doc-editor-canvas mx-auto max-w-[640px] rounded-lg border border-border bg-white p-6 text-neutral-900"
                  dangerouslySetInnerHTML={{ __html: tpl?.htmlContent ?? '' }}
                />
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {/* Add Leads / Emails / Custom Messages to Campaign Dialog */}
        <Dialog open={enrollOpen} onOpenChange={setEnrollOpen}>
          <DialogContent className={selectedCampaign.templateId ? 'max-w-xl' : 'max-w-3xl max-h-[90dvh] overflow-y-auto'}>
            <DialogHeader>
              <DialogTitle>
                {selectedCampaign.templateId ? 'Add Leads or Emails to Campaign' : 'Add Custom Recipients to Campaign'}
              </DialogTitle>
              <DialogDescription>
                Enroll additional contacts directly into{' '}
                <strong>{selectedCampaign.name}</strong>. Queued emails automatically respect the{' '}
                {formatDelayLabel(selectedCampaign.minDelaySeconds)} delay and global suppression list.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleEnrollRecipients} className="space-y-4">
              {!selectedCampaign.templateId ? (
                <CustomMessages
                  value={enrollCustomMessages}
                  change={setEnrollCustomMessages}
                  importAction={
                    <MessageImport
                      existing={enrollCustomMessages}
                      senders={senders.filter((s) => s.isActive).map((s) => ({ id: s.id, label: s.fromEmail, name: s.fromName }))}
                      apply={(batch) => {
                        setEnrollCustomMessages(batch.messages);
                        setEnrollError('');
                      }}
                    />
                  }
                />
              ) : (
                <>
              {!contactsReady && <p role="status">{contactsError || 'Loading contacts�'}</p>}
              {availableLeadsToAdd.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Select Existing Leads ({availableLeadsToAdd.length} available)
                    </Label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => {
                        if (enrollLeadIds.size === availableLeadsToAdd.length) {
                          setEnrollLeadIds(new Set());
                        } else {
                          setEnrollLeadIds(new Set(availableLeadsToAdd.map((l) => l.id)));
                        }
                      }}
                    >
                      {enrollLeadIds.size === availableLeadsToAdd.length
                        ? 'Clear Selection'
                        : 'Select All'}
                    </Button>
                  </div>
                  <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-muted/30 p-2.5">
                    {availableLeadsToAdd.map((lead) => (
                      <label
                        key={lead.id}
                        className="flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-sm hover:bg-accent"
                      >
                        <span className="flex items-center gap-2.5">
                          <Checkbox
                            checked={enrollLeadIds.has(lead.id)}
                            onCheckedChange={(checked) => {
                              setEnrollLeadIds((prev) => {
                                const next = new Set(prev);
                                if (checked) next.add(lead.id);
                                else next.delete(lead.id);
                                return next;
                              });
                            }}
                          />
                          <span className="font-medium">{lead.email}</span>
                        </span>
                        <span className="text-xs text-muted-foreground">{lead.company || '—'}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="enroll-emails">Or Paste New Email Addresses</Label>
                <Textarea
                  id="enroll-emails"
                  value={enrollRawEmails}
                  onChange={(e) => setEnrollRawEmails(e.target.value)}
                  placeholder={'alex@newstartup.io\njordan@agency.co'}
                  className="min-h-[96px] font-mono text-xs"
                />
                <p className="text-xs text-muted-foreground">
                  One email per line or comma-separated. New addresses are also saved to your global leads pool.
                </p>
              </div>
                </>
              )}

              {enrollError && <p role="alert" className="text-sm text-destructive">{enrollError}</p>}

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEnrollOpen(false)}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={
                    enrolling ||
                    (selectedCampaign.templateId
                      ? !contactsReady || (enrollLeadIds.size === 0 && !enrollRawEmails.includes('@'))
                      : enrollCustomMessages.length === 0 || enrollCustomMessages.some((m) => !ready(m)))
                  }
                >
                  <UserPlus className="h-4 w-4" /> {enrolling ? 'Enrolling...' : 'Enroll & Queue'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  if(createOpen) return <div className="mx-auto max-w-5xl space-y-5">
    <Link className="inline-flex items-center gap-2 text-sm text-muted-foreground" to={'/campaigns/'+section+scope}><ArrowLeft size={16}/>Back to {section} campaigns</Link>
    <h1 className="text-2xl font-semibold">New {section} campaign</h1>
          <form onSubmit={handleCreateCampaign} className="space-y-4">
              {custom && !contactsReady && <p role="status">{contactsError || 'Loading contacts…'}</p>}
            <div className="space-y-2">
              <Label htmlFor="camp-name">Campaign Name *</Label>
              <Input
                id="camp-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. December Founder Outreach"
              />
            </div>

            <div className={custom?'space-y-2':'grid grid-cols-1 gap-3 sm:grid-cols-2'}>
              <div className="space-y-2">

            {messages === null && <><Label>Email Template *</Label>
                <Select value={templateId} onValueChange={setTemplateId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose template" />
                  </SelectTrigger>
                  <SelectContent>
                    {templates.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select></>}
              </div>

              <div className="space-y-2">
                <Label htmlFor="campaign-audience">Target audience *</Label>
                <Select value={audienceMode} onValueChange={handleAudienceChange}>
                  <SelectTrigger id="campaign-audience">
                    <SelectValue placeholder="Choose audience" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{viewUser ? `Executive ${section} master list · active contacts` : `${custom ? 'Custom' : 'Bulk'} master list · all active contacts`}{masterCounts && ' ('+masterCounts.active.toLocaleString()+')'}</SelectItem>
                    {audienceLists.map((lst) => (
                      <SelectItem key={lst.id} value={lst.id}>
                        {lst.name} · {(lst.leadCount ?? 0).toLocaleString()} {lst.leadCount===1?'contact':'contacts'}
                      </SelectItem>
                    ))}
                    {custom && <SelectItem value="manual">Add recipients manually</SelectItem>}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {messages ? <>
              {contactsReady && <CustomMessages value={messages} change={setMessages} contacts={manualAudience ? undefined : activeEmails}
                importAction={manualAudience && <MessageImport existing={messages}
                  senders={senders.filter(s=>s.isActive).map(s=>({id:s.id,label:s.fromEmail,name:s.fromName}))}
                  apply={batch=>{
                    setMessages(batch.messages);
                    if(batch.name)setName(batch.name);
                    if(batch.minDelaySeconds)setMinDelaySeconds(String(batch.minDelaySeconds));
                    if(batch.senderIds){setSelectedSenderIds(batch.senderIds);setSenderSelectionInitialized(true);}
                    setSaveError('');
                  }}/>}
              />}
              {messages.length>10000 && <p role="alert" className="text-sm text-destructive">Custom campaigns support up to 10,000 recipients.</p>}
              {!!invalid.length && <p role="alert" className="text-sm text-destructive">{invalid.length} messages need attention. Check each subject, body, audience membership and tracking requirement. First address: {invalid[0].email}</p>}
            </> : <div className="rounded-lg border-l-4 border-emerald-600 bg-emerald-500/10 p-4 text-sm">
              <strong>Continuous enrollment</strong>
              <p>Each eligible contact gets this template once. New contacts join automatically, even after the queue empties. Sending waits for daily limits to reset. Pause temporarily or mark the campaign complete to stop permanently.</p>
            </div>}

            {/* Delay Between Emails Picker */}
            <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold">Minimum campaign delay (all senders)</Label>
                <span className="text-xs text-muted-foreground">
                  Current: {formatDelayLabel(Number(minDelaySeconds) || 5)}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DELAY_PRESETS.map((p) => (
                  <Button
                    key={p.value}
                    type="button"
                    size="sm"
                    variant={Number(minDelaySeconds) === p.value ? 'default' : 'outline'}
                    className="h-7 px-2.5 text-xs"
                    onClick={() => setMinDelaySeconds(String(p.value))}
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <Label htmlFor="create-delay-sec" className="text-xs text-muted-foreground">
                  Or custom seconds:
                </Label>
                <Input
                  id="create-delay-sec"
                  type="text"
                  inputMode="numeric"
                  value={minDelaySeconds}
                  onChange={(e) => setMinDelaySeconds(e.target.value.replace(/[^0-9]/g, ''))}
                  className="h-7 w-24 text-center text-xs"
                />
              </div>
            </div>

            <div className="space-y-2">
              {!senders.some(s=>s.isActive && selectedSenderIds.includes(s.id)) && <p role="status" className="text-sm">Select an enabled sender to launch. <Link className="underline" to={'/senders'+scope}>Manage senders</Link></p>}
              <Label>Rotating Sender Accounts ({selectedSenderIds.length} selected)</Label>
              <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
                {senders.map((snd) => (
                  <label
                    key={snd.id}
                    className="flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 hover:bg-accent"
                  >
                    <span className="flex items-center gap-2.5 text-sm">
                      <Checkbox
                        checked={selectedSenderIds.includes(snd.id)}
                        onCheckedChange={() => toggleSender(snd.id)}
                      />
                      <span>
                        <span className="font-medium text-foreground">{snd.fromName}</span>{' '}
                        <span className="text-xs text-muted-foreground">({snd.fromEmail})</span>
                      </span>
                    </span>
                    <Badge variant="secondary" className="uppercase text-[10px]">
                      {snd.isActive ? snd.provider : 'Paused'}
                    </Badge>
                  </label>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-3">
              <div className="flex items-center justify-between">
                <Label htmlFor="sw-opens" className="text-xs font-medium">
                  Track Opens
                </Label>
                <Switch id="sw-opens" checked={trackOpens} onCheckedChange={setTrackOpens} />
              </div>
              <div className="flex items-center justify-between">
                <Label htmlFor="sw-clicks" className="text-xs font-medium">
                  Track Clicks
                </Label>
                <Switch id="sw-clicks" checked={trackClicks} onCheckedChange={setTrackClicks} />
              </div>
              <div className="flex items-center justify-between">
                <Label htmlFor="sw-hp" className="text-xs font-medium">
                  Honeypot Trap
                </Label>
                <Switch
                  id="sw-hp"
                  checked={enableHoneypot}
                  onCheckedChange={setEnableHoneypot}
                />
              </div>
            </div>

            {saveError && <p role="alert" className="text-destructive">{saveError}</p>}
            <div className="flex flex-wrap items-center justify-end gap-3 border-t pt-4">
              <span className="mr-auto text-sm text-muted-foreground">Saving a draft does not send email.</span>
              <Button type="button" variant="outline" onClick={() => navigate('/campaigns/'+section+scope)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !name.trim() || !selectedSenderIds.length || (messages ? !contactsReady || !messages.length || messages.length>10000 || !!invalid.length : !templateId)}>
                <Check className="h-4 w-4" /> {saving?'Saving…':'Save draft'}
              </Button>
            </div>
          </form>
  </div>;

  // Campaign List View
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{custom?'Custom campaigns':mode==='bulk'?'Bulk campaigns':'Campaigns'}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {custom?'Write a different subject, message and follow-up sequence for each recipient.':mode==='bulk'?'One template for current and future contacts. You decide when enrollment ends.':'Choose one shared template or write individual emails.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {refreshControl}
          <CampaignGrantsDialog />
          {mode!=='custom' && <Button size="sm" onClick={()=>navigate('/campaigns/bulk/new'+scope)}><Plus size={16}/>New bulk campaign</Button>}
          {mode!=='bulk' && <Button size="sm" variant={custom?'default':'outline'} onClick={()=>navigate('/campaigns/custom/new'+scope)}><Plus size={16}/>New custom campaign</Button>}
        </div>
      </div>

      <nav aria-label="Campaign type" className="flex flex-wrap gap-5 border-b text-sm">
        {['','bulk','custom'].map((kind,i)=><Link key={kind} aria-current={(mode||'')===kind?'page':undefined}
          className={'border-b-2 pb-3 font-medium '+((mode||'')===kind?'border-emerald-600':'border-transparent text-muted-foreground')}
          to={'/campaigns'+(kind?'/'+kind:'')+scope}>{['All campaigns','Bulk','Custom'][i]}</Link>)}
      </nav>
      {mode!=='bulk' && <SequenceTabs active={followTab} onChange={setFollowTab}/>}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative max-w-md flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search campaigns by name, template, or status..."
            className="pl-9"
          />
        </div>
        <div className="w-44">
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger>
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="running">Running</SelectItem>
              <SelectItem value="waiting_for_quota">Waiting for quota</SelectItem>
              <SelectItem value="needs_attention">Needs attention</SelectItem>
              <SelectItem value="paused">Paused</SelectItem>
              <SelectItem value="draft">Draft</SelectItem>
              <SelectItem value="cancelled">Cancelled</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Campaigns Table */}
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                {(
                  [
                    ['name', 'Campaign', ''],
                    ['status', 'Status', ''],
                    ['delay', 'Delay', ''],
                    ['sent', 'Sent', 'text-right'],
                    ['openRate', 'Open %', 'text-right'],
                    ['clickRate', 'Click %', 'text-right'],
                    ['replyRate', 'Reply %', 'text-right'],
                    ['unsub', 'Unsub', 'text-right'],
                  ] as const
                ).map(([col, label, align]) => {
                  const active = campaignSortBy === col;
                  return (
                    <TableHead key={col} className={align}>
                      <button
                        type="button"
                        onClick={() => toggleCampaignSort(col)}
                        className={`inline-flex items-center gap-1 font-medium hover:text-foreground ${align ? 'justify-end' : ''}`}
                      >
                        {label}
                        {active ? (
                          campaignSortDir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />
                        ) : (
                          <ArrowUpDown className="h-3 w-3 opacity-40" />
                        )}
                      </button>
                    </TableHead>
                  );
                })}
                <TableHead className="text-right">Controls</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: 4 }).map((_, idx) => (
                  <TableRow key={idx}>
                    <TableCell colSpan={9} className="py-3">
                      <Skeleton className="h-8 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              ) : filteredCampaigns.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="py-12 text-center text-muted-foreground">
                    No campaigns found.
                  </TableCell>
                </TableRow>
              ) : (
                filteredCampaigns.map((c) => {
                  const tpl = templateMap.get(c.templateId);
                  return (
                    <TableRow key={c.id} className="cursor-pointer">
                      <TableCell onClick={() => openCampaignDetail(c)}>
                        <div className="font-semibold text-foreground hover:underline">
                          {c.name} {c.audienceMode === 'live' && <Badge variant="outline">Live</Badge>}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {tpl?.name ?? 'Custom messages'} · {c.senderIds.length} sender
                          {c.senderIds.length === 1 ? '' : 's'}
                        </div>
                      </TableCell>
                      <TableCell onClick={() => openCampaignDetail(c)}>
                        <Badge
                          variant={
                            c.status === 'running'
                              ? 'success'
                              : c.status === 'paused'
                                ? 'warning'
                                : c.status === 'cancelled'
                                  ? 'destructive'
                                  : 'secondary'
                          }
                        >
                          {c.status}
                        </Badge>
                        {queueNote(c)}
                      </TableCell>
                      <TableCell
                        className="text-xs text-muted-foreground"
                        onClick={() => openCampaignDetail(c)}
                      >
                        {formatDelayLabel(c.minDelaySeconds)}
                      </TableCell>
                      <TableCell
                        className="text-right font-medium"
                        onClick={() => openCampaignDetail(c)}
                      >
                        {c.sentCount}
                      </TableCell>
                      <TableCell
                        className="text-right font-medium text-emerald-600 dark:text-emerald-400"
                        onClick={() => openCampaignDetail(c)}
                      >
                        {pct(c.humanOpenCount, c.sentCount)}
                      </TableCell>
                      <TableCell
                        className="text-right font-medium"
                        onClick={() => openCampaignDetail(c)}
                      >
                        {pct(c.humanClickCount, c.sentCount)}
                      </TableCell>
                      <TableCell
                        className="text-right font-medium"
                        onClick={() => openCampaignDetail(c)}
                      >
                        {pct(c.replyCount, c.sentCount)}
                      </TableCell>
                      <TableCell
                        className="text-right font-medium text-muted-foreground"
                        onClick={() => openCampaignDetail(c)}
                      >
                        {c.unsubscribeCount}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openCampaignDetail(c)}
                          >
                            Open
                          </Button>
                          {(['running', 'waiting_for_quota', 'needs_attention'].includes(c.status)) && (
                            <Button
                              variant="outline"
                              size="icon-sm"
                              title="Pause"
                              onClick={() => updateCampaignStatus(c.id, 'paused')}
                            >
                              <Pause className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {(c.status === 'paused' || c.status === 'draft') && (
                            <Button
                              variant="outline"
                              size="icon-sm"
                              title={c.status==='draft'?'Launch':'Resume'}
                              onClick={() => updateCampaignStatus(c.id, 'running')}
                            >
                              <Play className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {c.status !== 'cancelled' && c.status !== 'completed' && (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              title="Cancel Campaign"
                              onClick={() => updateCampaignStatus(c.id, 'cancelled')}
                            >
                              <Ban className="h-3.5 w-3.5 text-destructive" />
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            title="Delete Campaign"
                            onClick={() => { setDeleteError(''); setDeleteTarget(c); }}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-destructive" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={Boolean(deleteTarget)} onOpenChange={open => {if (!open) setDeleteTarget(null);}}>
        <DialogContent><DialogHeader><DialogTitle>Delete campaign?</DialogTitle><DialogDescription>Delete {deleteTarget?.name}? This cannot be undone.</DialogDescription></DialogHeader>
        {deleteError && <p role="alert" className="text-destructive">{deleteError}</p>}
        <DialogFooter><Button variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button><Button variant="destructive" onClick={() => deleteTarget && void handleDeleteCampaign(deleteTarget)}>Delete campaign</Button></DialogFooter></DialogContent>
      </Dialog>
    </div>
  );
}
