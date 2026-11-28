import React, { useMemo, useState } from 'react';
import { Ban, Plus, Search, ShieldOff, Trash2 } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui';
import { apiFetch } from '../../lib/api';
import { useWorkspace, type SuppressionRecord } from '../../lib/store';

export function SuppressionView() {
  const { suppressions, setSuppressions } = useWorkspace();
  const [pattern, setPattern] = useState('');
  const [reason, setReason] = useState<SuppressionRecord['reason']>('manual');
  const [search, setSearch] = useState('');
  const [reasonFilter, setReasonFilter] = useState<string>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppressions.filter((s) => {
      if (reasonFilter !== 'all' && s.reason !== reasonFilter) return false;
      if (!q) return true;
      return s.pattern.toLowerCase().includes(q) || s.reason.toLowerCase().includes(q);
    });
  }, [suppressions, search, reasonFilter]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pattern.trim().toLowerCase();
    if (!cleaned) return;
    if (suppressions.some((s) => s.pattern === cleaned)) return;

    try {
      const created = await apiFetch<{ id: string; pattern: string; reason: string; createdAt: string }>(
        '/suppression',
        { method: 'POST', body: JSON.stringify({ pattern: cleaned, reason }) },
      );
      setSuppressions((prev) => [
        {
          id: created.id,
          pattern: created.pattern,
          reason: (created.reason as SuppressionRecord['reason']) ?? 'manual',
          createdAt: String(created.createdAt ?? '').slice(0, 10),
        },
        ...prev,
      ]);
      setPattern('');
    } catch {
      // Keep the entry out of the list if it could not be persisted.
    }
  };

  const handleRemove = async (id: string) => {
    if (!window.confirm('Remove this suppression rule?')) return;
    try {
      await apiFetch(`/suppression/${id}`, { method: 'DELETE' });
      setSuppressions((prev) => prev.filter((s) => s.id !== id));
    } catch {
      // Leave the rule in place if deletion fails.
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          Suppression &amp; Do-Not-Contact
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Global blocklist enforced before any campaign dispatches. Supports exact emails and full{' '}
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">@domain.com</code> rules.
        </p>
      </div>

      {/* Add Rule Card */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldOff className="h-4 w-4 text-destructive" /> Add Suppression Rule
          </CardTitle>
          <CardDescription>
            Addresses added via RFC 8058 one-click unsubscribe links or bounces appear here automatically.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleAdd} className="flex flex-col gap-3 sm:flex-row">
            <Input
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              placeholder="user@domain.com or @blocked-domain.com"
              className="flex-1"
              required
            />
            <div className="w-full sm:w-44">
              <Select
                value={reason}
                onValueChange={(v) => setReason(v as SuppressionRecord['reason'])}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="manual">Manual DNC</SelectItem>
                  <SelectItem value="unsubscribe">Unsubscribe</SelectItem>
                  <SelectItem value="hard_bounce">Hard Bounce</SelectItem>
                  <SelectItem value="complaint">Spam Complaint</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button type="submit">
              <Plus className="h-4 w-4" /> Block Address
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Filter + Table */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative max-w-sm flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search blocked emails or domains..."
                className="pl-9"
              />
            </div>
            <div className="w-44">
              <Select value={reasonFilter} onValueChange={setReasonFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="Filter Reason" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Reasons ({suppressions.length})</SelectItem>
                  <SelectItem value="unsubscribe">Unsubscribe</SelectItem>
                  <SelectItem value="hard_bounce">Hard Bounce</SelectItem>
                  <SelectItem value="complaint">Complaint</SelectItem>
                  <SelectItem value="manual">Manual</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Email / Domain Pattern</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Added On</TableHead>
                <TableHead className="w-20 text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="py-10 text-center text-muted-foreground">
                    <Ban className="mx-auto mb-2 h-5 w-5 opacity-40" />
                    No suppression entries match your filter.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono text-sm font-medium">{item.pattern}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          item.reason === 'unsubscribe'
                            ? 'warning'
                            : item.reason === 'manual'
                              ? 'secondary'
                              : 'destructive'
                        }
                      >
                        {item.reason.replace('_', ' ')}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{item.createdAt}</TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => handleRemove(item.id)}
                        aria-label={`Remove ${item.pattern}`}
                      >
                        <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
