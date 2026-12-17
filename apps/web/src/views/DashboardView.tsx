import {Cleanup} from '../components/Cleanup';
import { PerformanceReport } from '../components/PerformanceReport';
import React, { useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bot,
  Filter,
  MailCheck,
  MessageSquareText,
  MousePointerClick,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Label,
  Progress,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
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
} from '../components/ui';
import { useWorkspace } from '../lib/store';

function pct(part: number, total: number): number {
  if (!total) return 0;
  return Number(((part / total) * 100).toFixed(1));
}

export function DashboardView() {
  const { campaigns, templates, senders, apiConnected, isLoading } = useWorkspace();
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>('all');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('all');

  const templateMap = useMemo(
    () => new Map(templates.map((t) => [t.id, t])),
    [templates],
  );

  const filteredCampaigns = useMemo(() => {
    return campaigns.filter((c) => {
      if (selectedCampaignId !== 'all' && c.id !== selectedCampaignId) return false;
      if (selectedTemplateId !== 'all' && c.templateId !== selectedTemplateId) return false;
      return true;
    });
  }, [campaigns, selectedCampaignId, selectedTemplateId]);

  const totals = useMemo(() => {
    const sent = filteredCampaigns.reduce((sum, c) => sum + c.sentCount, 0);
    const humanOpens = filteredCampaigns.reduce((sum, c) => sum + c.humanOpenCount, 0);
    const botOpens = filteredCampaigns.reduce((sum, c) => sum + c.botOpenCount, 0);
    const humanClicks = filteredCampaigns.reduce((sum, c) => sum + c.humanClickCount, 0);
    const botClicks = filteredCampaigns.reduce((sum, c) => sum + c.botClickCount, 0);
    const replies = filteredCampaigns.reduce((sum, c) => sum + c.replyCount, 0);
    const bounces = filteredCampaigns.reduce((sum, c) => sum + c.bounceCount, 0);
    const unsubscribes = filteredCampaigns.reduce((sum, c) => sum + c.unsubscribeCount, 0);

    const botBreakdown = filteredCampaigns.reduce(
      (acc, c) => ({
        appleMpp: acc.appleMpp + c.botBreakdown.appleMpp,
        securityScanners: acc.securityScanners + c.botBreakdown.securityScanners,
        honeypotTraps: acc.honeypotTraps + c.botBreakdown.honeypotTraps,
        sub5sBursts: acc.sub5sBursts + c.botBreakdown.sub5sBursts,
      }),
      { appleMpp: 0, securityScanners: 0, honeypotTraps: 0, sub5sBursts: 0 },
    );

    return {
      sent,
      humanOpens,
      botOpens,
      humanClicks,
      botClicks,
      replies,
      bounces,
      unsubscribes,
      openRate: pct(humanOpens, sent),
      rawOpenRate: pct(humanOpens + botOpens, sent),
      clickRate: pct(humanClicks, sent),
      replyRate: pct(replies, sent),
      bounceRate: pct(bounces, sent),
      unsubscribeRate: pct(unsubscribes, sent),
      totalBotFiltered: botOpens + botClicks,
      botBreakdown,
    };
  }, [filteredCampaigns]);

  const templateMetrics = useMemo(() => {
    return templates
      .filter((t) => selectedTemplateId === 'all' || t.id === selectedTemplateId)
      .map((tpl) => {
        const linked = filteredCampaigns.filter((c) => c.templateId === tpl.id);
        const sent = linked.reduce((s, c) => s + c.sentCount, 0);
        const humanOpens = linked.reduce((s, c) => s + c.humanOpenCount, 0);
        const humanClicks = linked.reduce((s, c) => s + c.humanClickCount, 0);
        const replies = linked.reduce((s, c) => s + c.replyCount, 0);
        const bounces = linked.reduce((s, c) => s + c.bounceCount, 0);
        return {
          id: tpl.id,
          name: tpl.name,
          subject: tpl.subject,
          campaignsCount: linked.length,
          sent,
          humanOpens,
          openRate: pct(humanOpens, sent),
          humanClicks,
          clickRate: pct(humanClicks, sent),
          replies,
          replyRate: pct(replies, sent),
          bounces,
        };
      });
  }, [templates, filteredCampaigns, selectedTemplateId]);

  const botItems = [
    {
      label: 'Apple Mail Privacy Protection (MPP)',
      count: totals.botBreakdown.appleMpp,
      desc: 'Proxy image prefetches from Apple 17.0.0.0/8 relays',
    },
    {
      label: 'Enterprise Security Link Scanners',
      count: totals.botBreakdown.securityScanners,
      desc: 'Microsoft Defender Safe Links, Mimecast, Proofpoint',
    },
    {
      label: 'Invisible Honeypot Trap Hits',
      count: totals.botBreakdown.honeypotTraps,
      desc: 'Automated crawlers that clicked hidden /t/hp/ traps',
    },
    {
      label: 'Sub-5s Delivery Bursts',
      count: totals.botBreakdown.sub5sBursts,
      desc: 'Clicks/opens firing < 5,000ms after SMTP acceptance',
    },
  ];
  const botMax = Math.max(1, ...botItems.map((b) => b.count));

  const hasFilters = selectedCampaignId !== 'all' || selectedTemplateId !== 'all';

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="space-y-2">
          <Skeleton className="h-8 w-44" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <Skeleton className="h-16 w-full rounded-xl" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i}>
              <CardHeader className="pb-2">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-8 w-20" />
              </CardHeader>
              <CardContent>
                <Skeleton className="h-3 w-36" />
              </CardContent>
            </Card>
          ))}
        </div>
        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-48" />
          </CardHeader>
          <CardContent className="space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Analytics</h1>
            <Badge variant={apiConnected ? 'success' : 'secondary'}>
              {apiConnected ? 'Live API' : 'Workspace Live Data'}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Verified human engagement across campaigns and templates with 4-stage bot &amp; MPP filtering.
          </p>
        </div>
      </div>

      {/* Clean Dedicated Filter Bar with Crisp Dropdowns */}
      <Card>
        <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Filter className="h-3.5 w-3.5" /> Campaign
              </Label>
              <Select value={selectedCampaignId} onValueChange={setSelectedCampaignId}>
                <SelectTrigger className="h-9 w-[240px] bg-background">
                  <SelectValue placeholder="All Campaigns" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Campaigns ({campaigns.length})</SelectItem>
                  {campaigns.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-medium text-muted-foreground">Template</Label>
              <Select value={selectedTemplateId} onValueChange={setSelectedTemplateId}>
                <SelectTrigger className="h-9 w-[240px] bg-background">
                  <SelectValue placeholder="All Templates" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Templates ({templates.length})</SelectItem>
                  {templates.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {hasFilters && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSelectedCampaignId('all');
                setSelectedTemplateId('all');
              }}
            >
              Reset Filters
            </Button>
          )}
        </CardContent>
      </Card>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription className="font-medium">Emails Sent</CardDescription>
            <MailCheck className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totals.sent.toLocaleString()}</div>
            <p className="mt-1 text-xs text-muted-foreground">
              {totals.bounces} bounced ({totals.bounceRate}%) · {totals.unsubscribes} unsubscribed
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription className="font-medium">Verified Human Open Rate</CardDescription>
            <TrendingUp className="h-4 w-4 text-emerald-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totals.openRate}%</div>
            <p className="mt-1 text-xs text-muted-foreground">
              {totals.humanOpens.toLocaleString()} human opens (raw w/ bots: {totals.rawOpenRate}%)
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription className="font-medium">Verified Human Click Rate</CardDescription>
            <MousePointerClick className="h-4 w-4 text-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totals.clickRate}%</div>
            <p className="mt-1 text-xs text-muted-foreground">
              {totals.humanClicks.toLocaleString()} human clicks · {totals.botClicks} scanner clicks filtered
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription className="font-medium">Reply Rate</CardDescription>
            <MessageSquareText className="h-4 w-4 text-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totals.replyRate}%</div>
            <p className="mt-1 text-xs text-muted-foreground">
              {totals.replies.toLocaleString()} total replies across {filteredCampaigns.length} campaigns
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Sending Accounts */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Sending Accounts</CardTitle>
            <CardDescription>
              The email accounts used to send campaigns. Manage them in Senders &amp; Warmup.
            </CardDescription>
          </div>
          <Badge variant="secondary">{senders.length} connected</Badge>
        </CardHeader>
        <CardContent className="p-0">
          {senders.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-muted-foreground">
              No sending accounts connected yet.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>From Name</TableHead>
                  <TableHead>Sending Email</TableHead>
                  <TableHead>Provider</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Sent Today / Limit</TableHead>
                  <TableHead className="text-right">Warmup</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {senders.map((sender) => (
                  <TableRow key={sender.id}>
                    <TableCell className="font-medium">{sender.fromName}</TableCell>
                    <TableCell className="font-mono text-xs">{sender.fromEmail}</TableCell>
                    <TableCell>{sender.provider.toUpperCase()}</TableCell>
                    <TableCell>
                      <Badge variant={sender.isActive ? 'success' : 'secondary'}>
                        {sender.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      {sender.sentToday} / {sender.dailyLimit}
                    </TableCell>
                    <TableCell className="text-right">Day {sender.warmupDay}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Detailed Breakdown Tabs */}
      <PerformanceReport />
      <Cleanup />
      <Tabs defaultValue="campaigns" className="space-y-4">
        <TabsList className="h-auto max-w-full flex-wrap">
          <TabsTrigger value="campaigns">
            <BarChart3 className="h-3.5 w-3.5" /> By Campaign
          </TabsTrigger>
          <TabsTrigger value="templates">
            <Activity className="h-3.5 w-3.5" /> By Template
          </TabsTrigger>
          <TabsTrigger value="bots">
            <Bot className="h-3.5 w-3.5" /> Bot &amp; MPP Defense ({totals.totalBotFiltered})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="campaigns">
          <Card>
            <CardHeader>
              <CardTitle>Campaign Performance</CardTitle>
              <CardDescription>
                Side-by-side verified open, click, reply, and bot-filtered metrics for every campaign.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Campaign</TableHead>
                    <TableHead>Template</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Sent</TableHead>
                    <TableHead className="text-right">Human Open %</TableHead>
                    <TableHead className="text-right">Human Click %</TableHead>
                    <TableHead className="text-right">Reply %</TableHead>
                    <TableHead className="text-right">Bots Filtered</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredCampaigns.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="py-10 text-center text-muted-foreground">
                        No campaigns match the selected filters.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredCampaigns.map((c) => {
                      const tpl = templateMap.get(c.templateId);
                      const openPct = pct(c.humanOpenCount, c.sentCount);
                      const clickPct = pct(c.humanClickCount, c.sentCount);
                      const replyPct = pct(c.replyCount, c.sentCount);
                      return (
                        <TableRow key={c.id}>
                          <TableCell className="font-medium">{c.name}</TableCell>
                          <TableCell className="text-muted-foreground">
                            {tpl?.name ?? 'Untitled Template'}
                          </TableCell>
                          <TableCell>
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
                          </TableCell>
                          <TableCell className="text-right font-medium">
                            {c.sentCount.toLocaleString()}
                          </TableCell>
                          <TableCell className="text-right">
                            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                              {openPct}%
                            </span>{' '}
                            <span className="text-xs text-muted-foreground">({c.humanOpenCount})</span>
                          </TableCell>
                          <TableCell className="text-right">
                            <span className="font-semibold text-foreground">{clickPct}%</span>{' '}
                            <span className="text-xs text-muted-foreground">({c.humanClickCount})</span>
                          </TableCell>
                          <TableCell className="text-right">
                            <span className="font-semibold text-foreground">{replyPct}%</span>{' '}
                            <span className="text-xs text-muted-foreground">({c.replyCount})</span>
                          </TableCell>
                          <TableCell className="text-right text-muted-foreground">
                            {c.botOpenCount + c.botClickCount}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="templates">
          <Card>
            <CardHeader>
              <CardTitle>Template Performance</CardTitle>
              <CardDescription>
                Aggregated delivery, open, click, and reply conversion rates grouped by email template.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Template Name</TableHead>
                    <TableHead>Subject Line</TableHead>
                    <TableHead className="text-right">Campaigns</TableHead>
                    <TableHead className="text-right">Sent</TableHead>
                    <TableHead className="text-right">Open Rate</TableHead>
                    <TableHead className="text-right">Click Rate</TableHead>
                    <TableHead className="text-right">Reply Rate</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {templateMetrics.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell className="font-medium">{t.name}</TableCell>
                      <TableCell className="text-muted-foreground">{t.subject}</TableCell>
                      <TableCell className="text-right">{t.campaignsCount}</TableCell>
                      <TableCell className="text-right font-medium">{t.sent.toLocaleString()}</TableCell>
                      <TableCell className="text-right font-semibold text-emerald-600 dark:text-emerald-400">
                        {t.openRate}%
                      </TableCell>
                      <TableCell className="text-right font-semibold">{t.clickRate}%</TableCell>
                      <TableCell className="text-right font-semibold">{t.replyRate}%</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="bots">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 text-amber-500" />
                    4-Stage Bot &amp; Proxy Classification Breakdown
                  </CardTitle>
                  <CardDescription className="mt-1">
                    {totals.totalBotFiltered} automated events intercepted and separated from human metrics.
                  </CardDescription>
                </div>
                <Badge variant="warning">{totals.totalBotFiltered} Filtered</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              {botItems.map((item) => (
                <div key={item.label} className="space-y-1.5">
                  <div className="flex items-center justify-between text-sm">
                    <div>
                      <span className="font-medium text-foreground">{item.label}</span>
                      <span className="ml-2 text-xs text-muted-foreground">{item.desc}</span>
                    </div>
                    <span className="font-semibold tabular-nums text-foreground">{item.count}</span>
                  </div>
                  <Progress value={Math.round((item.count / botMax) * 100)} />
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
