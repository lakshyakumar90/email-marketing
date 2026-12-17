import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  Code2,
  Copy,
  Eye,
  FileText,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Monitor,
  MousePointerClick,
  Pencil,
  Plus,
  Save,
  Smartphone,
  Sparkles,
  Strikethrough,
  Tag,
  Trash2,
  Underline,
  Wand2,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
} from '../components/ui';
import { apiFetch } from '../lib/api';
import {
  DEFAULT_UNSUBSCRIBE_FOOTER,
  useWorkspace,
  mapLead,
  type ApiLead,
  type LeadRecord,
  type TemplateRecord,
} from '../lib/store';

const MERGE_TAGS = [
  { label: 'First Name', token: '{{first_name | default: "there"}}' },
  { label: 'Business Name', token: '{{business_name}}' },
  { label: 'Business Slug', token: '{{business_slug}}' },
  { label: 'Domain', token: '{{domain}}' },
  { label: 'Website URL', token: '{{website}}' },
  { label: 'Unsubscribe URL', token: '{{unsubscribe_url}}' },
];

function formatHtml(raw: string): string {
  const voidTags = new Set(['br', 'hr', 'img', 'input', 'meta', 'link']);
  const tokens = raw
    .replace(/>\s+</g, '><')
    .trim()
    .split(/(<[^>]+>)/g)
    .filter((t) => t.trim().length > 0);

  let indent = 0;
  const lines: string[] = [];

  for (const token of tokens) {
    const isClosing = /^<\/[^>]+>$/.test(token);
    const isSelfClosing = /\/>$/.test(token);
    const tagMatch = token.match(/^<\/?([a-zA-Z0-9-]+)/);
    const tagName = tagMatch ? tagMatch[1].toLowerCase() : '';
    const isVoid = voidTags.has(tagName);

    if (isClosing) {
      indent = Math.max(0, indent - 1);
    }

    lines.push(`${'  '.repeat(indent)}${token.trim()}`);

    if (token.startsWith('<') && !isClosing && !isSelfClosing && !isVoid && !token.startsWith('<!')) {
      indent += 1;
    }
  }
  return lines.join('\n');
}

function renderPreviewHtml(html: string, lead?: LeadRecord): string {
  const firstName = lead?.firstName || 'Sarah';
  const company = lead?.company || 'Acme Plumbing Co';
  const slug = company.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const website = lead?.website || 'https://acmeplumbing.com';
  const domain = website.replace(/^https?:\/\//, '').replace(/\/.*$/, '');

  return html
    .replace(/\{\{\s*first_name\s*(\|\s*default:\s*["'][^"']*["'])?\s*\}\}/gi, firstName)
    .replace(/\{\{\s*business_name\s*\}\}/gi, company)
    .replace(/\{\{\s*business_slug\s*\}\}/gi, slug)
    .replace(/\{\{\s*domain\s*\}\}/gi, domain)
    .replace(/\{\{\s*website\s*\}\}/gi, website)
    .replace(/\{\{\s*unsubscribe_url\s*\}\}/gi, '#unsubscribe-preview');
}

function rgbToHex(color: string): string {
  if (!color) return '#171717';
  if (color.startsWith('#')) return color;
  const m = color.match(/\d+/g);
  if (!m || m.length < 3) return '#171717';
  return (
    '#' +
    m
      .slice(0, 3)
      .map((n) => Number(n).toString(16).padStart(2, '0'))
      .join('')
  );
}

interface DetectedLinkInfo {
  index: number;
  text: string;
  href: string;
  isButton: boolean;
}

export function TemplateStudioView() {
  const { templates, setTemplates, leads } = useWorkspace();
  const [activeId, setActiveId] = useState<string>(templates[0]?.id ?? '');
  const activeTemplate = templates.find((t) => t.id === activeId) ?? templates[0];

  const [name, setName] = useState(activeTemplate?.name ?? 'Untitled Template');
  const [subject, setSubject] = useState(activeTemplate?.subject ?? '');
  const [html, setHtml] = useState(activeTemplate?.htmlContent ?? '');
  const [mode, setMode] = useState<'document' | 'code' | 'preview'>('document');
  const [includeUnsubscribe, setIncludeUnsubscribe] = useState(true);
  const [selectedPreviewContact, setSelectedPreviewContact] = useState<LeadRecord>();
  const [previewSearch, setPreviewSearch] = useState('');
  const [previewResults, setPreviewResults] = useState<LeadRecord[]>([]);
  const [previewSearchStatus, setPreviewSearchStatus] = useState('');
  useEffect(() => {
    const search = previewSearch.trim();
    if (mode !== 'preview' || !search) return;
    const controller = new AbortController();
    setPreviewResults([]);
    setPreviewSearchStatus('Searching…');
    const timer = setTimeout(async () => {
      try {
        const results = await apiFetch<{ items: ApiLead[] }>(
          `/leads?limit=50&search=${encodeURIComponent(search)}`, { signal: controller.signal },
        );
        if (!controller.signal.aborted) {
          setPreviewResults(results.items.map(mapLead));
          setPreviewSearchStatus(results.items.length ? '' : 'No matching contacts.');
        }
      } catch {
        if (!controller.signal.aborted) setPreviewSearchStatus('Could not search contacts.');
      }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [mode, previewSearch]);
  const [previewDark, setPreviewDark] = useState(false);
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  // Selected Button / Link Inspector state (works on any <a> including "View 2-Minute Audit")
  const selectedAnchorRef = useRef<HTMLAnchorElement | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [selText, setSelText] = useState('');
  const [selHref, setSelHref] = useState('');
  const [selBg, setSelBg] = useState('#171717');
  const [selTextColor, setSelTextColor] = useState('#ffffff');
  const [selIsButton, setSelIsButton] = useState(true);

  // Dialogs for inserting new Link or CTA Button
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('https://');
  const [linkText, setLinkText] = useState('');

  const [ctaDialogOpen, setCtaDialogOpen] = useState(false);
  const [ctaLabel, setCtaLabel] = useState('Book a 15-Min Call');
  const [ctaUrl, setCtaUrl] = useState('https://mailforge.io/demo');
  const [ctaColor, setCtaColor] = useState('#171717');

  const editorRef = useRef<HTMLDivElement | null>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const clearSelectedAnchorHighlight = () => {
    if (selectedAnchorRef.current) {
      selectedAnchorRef.current.removeAttribute('data-selected-link');
      selectedAnchorRef.current = null;
    }
    setInspectorOpen(false);
  };

  const selectTemplate = (id: string) => {
    const found = templates.find((t) => t.id === id);
    if (!found) return;
    clearSelectedAnchorHighlight();
    setActiveId(found.id);
    setName(found.name);
    setSubject(found.subject);
    setHtml(found.htmlContent);
    setIncludeUnsubscribe(
      found.htmlContent.includes('data-mailforge-unsubscribe') ||
        found.htmlContent.includes('{{unsubscribe_url}}'),
    );
  };

  // Sync HTML into contentEditable ONLY when switching mode or template
  useEffect(() => {
    if (mode === 'document' && editorRef.current) {
      editorRef.current.innerHTML = html;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, activeId]);

  const syncFromEditor = () => {
    if (!editorRef.current) return;
    // Strip transient selection highlight before persisting HTML
    const clone = editorRef.current.cloneNode(true) as HTMLDivElement;
    clone.querySelectorAll('[data-selected-link]').forEach((el) => {
      el.removeAttribute('data-selected-link');
    });
    setHtml(clone.innerHTML);
  };

  const saveSelection = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange();
    }
  };

  const restoreSelection = () => {
    editorRef.current?.focus();
    const sel = window.getSelection();
    if (sel && savedRangeRef.current) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
    }
  };

  const exec = (command: string, value?: string) => {
    restoreSelection();
    document.execCommand(command, false, value);
    syncFromEditor();
  };

  const insertHtmlAtCursor = (snippet: string) => {
    if (mode === 'document' && editorRef.current) {
      restoreSelection();
      document.execCommand('insertHTML', false, snippet);
      syncFromEditor();
    } else {
      setHtml((prev) => `${prev}\n${snippet}`);
    }
  };

  const openInspectorForAnchor = (anchor: HTMLAnchorElement) => {
    if (selectedAnchorRef.current && selectedAnchorRef.current !== anchor) {
      selectedAnchorRef.current.removeAttribute('data-selected-link');
    }
    selectedAnchorRef.current = anchor;
    anchor.setAttribute('data-selected-link', 'true');
    const isBtn =
      anchor.getAttribute('data-mailforge-cta') === 'true' ||
      Boolean(anchor.style.backgroundColor) ||
      anchor.style.display === 'inline-block';
    setSelText(anchor.textContent ?? '');
    setSelHref(anchor.getAttribute('href') ?? '');
    setSelBg(rgbToHex(anchor.style.backgroundColor || '#171717'));
    setSelTextColor(rgbToHex(anchor.style.color || (isBtn ? '#ffffff' : '#171717')));
    setSelIsButton(isBtn);
    setInspectorOpen(true);
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest('a') as HTMLAnchorElement | null;
    if (anchor && editorRef.current?.contains(anchor)) {
      e.preventDefault();
      openInspectorForAnchor(anchor);
    } else {
      clearSelectedAnchorHighlight();
      saveSelection();
    }
  };

  const applyAnchorEdits = (patch: {
    text?: string;
    href?: string;
    bg?: string;
    textColor?: string;
    isButton?: boolean;
  }) => {
    const anchor = selectedAnchorRef.current;
    if (!anchor) return;
    const nextText = patch.text ?? selText;
    const nextHref = patch.href ?? selHref;
    const nextBg = patch.bg ?? selBg;
    const nextColor = patch.textColor ?? selTextColor;
    const nextIsBtn = patch.isButton ?? selIsButton;

    anchor.textContent = nextText;
    anchor.setAttribute('href', nextHref);

    if (nextIsBtn) {
      anchor.setAttribute('data-mailforge-cta', 'true');
      anchor.style.display = 'inline-block';
      anchor.style.padding = '10px 20px';
      anchor.style.backgroundColor = nextBg;
      anchor.style.color = nextColor;
      anchor.style.borderRadius = '6px';
      anchor.style.textDecoration = 'none';
      anchor.style.fontWeight = '600';
    } else {
      anchor.removeAttribute('data-mailforge-cta');
      anchor.style.display = '';
      anchor.style.padding = '';
      anchor.style.backgroundColor = '';
      anchor.style.borderRadius = '';
      anchor.style.fontWeight = '';
      anchor.style.color = nextColor === '#ffffff' ? '#171717' : nextColor;
      anchor.style.textDecoration = 'underline';
    }
    syncFromEditor();
  };

  const deleteSelectedAnchor = () => {
    const anchor = selectedAnchorRef.current;
    if (!anchor) return;
    anchor.remove();
    selectedAnchorRef.current = null;
    setInspectorOpen(false);
    syncFromEditor();
  };

  // List all editable buttons/links in the current template (excluding unsubscribe footer)
  const detectedLinks: DetectedLinkInfo[] = useMemo(() => {
    if (typeof window === 'undefined') return [];
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const anchors = Array.from(doc.querySelectorAll('a'));
    return anchors
      .map((a, index) => ({
        index,
        text: (a.textContent ?? '').trim() || a.getAttribute('href') || 'Link',
        href: a.getAttribute('href') ?? '',
        isButton:
          a.getAttribute('data-mailforge-cta') === 'true' ||
          Boolean(a.style.backgroundColor),
      }))
      .filter((item) => !item.href.includes('unsubscribe'));
  }, [html]);

  const selectLinkByIndex = (index: number) => {
    if (mode !== 'document') setMode('document');
    setTimeout(() => {
      if (!editorRef.current) return;
      const anchors = Array.from(editorRef.current.querySelectorAll('a'));
      const target = anchors[index];
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        openInspectorForAnchor(target);
      }
    }, 30);
  };

  const handleImageFile = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      if (!dataUrl) return;
      insertHtmlAtCursor(
        `<p style="text-align:center;"><img src="${dataUrl}" alt="${file.name}" style="max-width:100%;height:auto;border-radius:8px;margin:12px 0;" /></p>`,
      );
    };
    reader.readAsDataURL(file);
  };

  const handleDropOnCanvas = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingImage(false);
    const files = Array.from(e.dataTransfer.files);
    const img = files.find((f) => f.type.startsWith('image/'));
    if (img) handleImageFile(img);
  };

  const ensureUnsubscribeInHtml = (rawHtml: string, enabled: boolean): string => {
    const hasFooter =
      rawHtml.includes('data-mailforge-unsubscribe') || rawHtml.includes('{{unsubscribe_url}}');
    if (enabled && !hasFooter) {
      return `${rawHtml.trim()}\n${DEFAULT_UNSUBSCRIBE_FOOTER}`;
    }
    if (!enabled && rawHtml.includes('data-mailforge-unsubscribe')) {
      return rawHtml.replace(
        /<div[^>]*data-mailforge-unsubscribe="true"[\s\S]*?<\/div>/gi,
        '',
      );
    }
    return rawHtml;
  };

  const handleToggleUnsubscribe = (checked: boolean) => {
    setIncludeUnsubscribe(checked);
    const updated = ensureUnsubscribeInHtml(html, checked);
    setHtml(updated);
    if (editorRef.current) {
      editorRef.current.innerHTML = updated;
    }
  };

  const handleSave = async () => {
    clearSelectedAnchorHighlight();
    const finalHtml = ensureUnsubscribeInHtml(html, includeUnsubscribe);
    setHtml(finalHtml);
    if (activeTemplate) {
      const payload = {
        name: name.trim() || 'Untitled Template',
        subject: subject.trim() || '(no subject)',
        editorMode: 'html',
        htmlContent: finalHtml,
        textContent: null,
      };
      try {
        await apiFetch(`/templates/${activeTemplate.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setTemplates((prev) =>
          prev.map((t) =>
            t.id === activeTemplate.id
              ? {
                  ...t,
                  name: payload.name,
                  subject: payload.subject,
                  htmlContent: finalHtml,
                  updatedAt: new Date().toISOString().slice(0, 10),
                }
              : t,
          ),
        );
      } catch {
        // Keep the local edit in the editor if the API is unavailable.
      }
    }
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleNewTemplate = async () => {
    clearSelectedAnchorHighlight();
    const htmlContent = `<h1>Hello {{first_name | default: "there"}},</h1>
<p>Start typing your email here â€” format headings, bold/italic text, lists, or drag and drop images directly onto the page.</p>
<p><a href="https://mailforge.io/demo" data-mailforge-cta="true" style="display:inline-block;padding:10px 20px;background-color:#171717;color:#ffffff;border-radius:6px;text-decoration:none;font-weight:600;">Book a Quick Call</a></p>
${DEFAULT_UNSUBSCRIBE_FOOTER}`;
    try {
      const created = await apiFetch<{
        id: string;
        name: string;
        subject: string;
        htmlContent: string;
        updatedAt: string;
      }>('/templates', {
        method: 'POST',
        body: JSON.stringify({
          name: `New Email Template ${templates.length + 1}`,
          subject: 'Quick note for {{business_name}}',
          editorMode: 'html',
          htmlContent,
        }),
      });
      const record: TemplateRecord = {
        id: created.id,
        name: created.name,
        subject: created.subject,
        htmlContent: created.htmlContent,
        updatedAt: String(created.updatedAt).slice(0, 10),
      };
      setTemplates((prev) => [record, ...prev]);
      setActiveId(record.id);
      setName(record.name);
      setSubject(record.subject);
      setHtml(record.htmlContent);
      setIncludeUnsubscribe(true);
      setMode('document');
    } catch {
      // Nothing to do when the API is offline.
    }
  };

  const handleDeleteTemplate = async () => {
    if (!activeTemplate) return;
    if (!window.confirm(`Delete template "${activeTemplate.name}"? This cannot be undone.`)) return;
    const id = activeTemplate.id;
    try {
      await apiFetch(`/templates/${id}`, { method: 'DELETE' });
      const remaining = templates.filter((t) => t.id !== id);
      setTemplates(remaining);
      const next = remaining[0];
      setActiveId(next?.id ?? '');
      setName(next?.name ?? 'Untitled Template');
      setSubject(next?.subject ?? '');
      setHtml(next?.htmlContent ?? '');
    } catch {
      // Leave the template in place if deletion fails.
    }
  };

  const handleFormatCode = () => setHtml((prev) => formatHtml(prev));

  const handleCopyCode = () => {
    navigator.clipboard?.writeText(formatHtml(html)).catch(() => {});
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const previewLead = selectedPreviewContact ?? leads[0];
  const previewOptions = previewSearch.trim() ? previewResults : leads;
  const previewContacts = previewLead && !previewOptions.some(contact => contact.id === previewLead.id)
    ? [previewLead, ...previewOptions]
    : previewOptions;

  const renderedPreview = useMemo(
    () => renderPreviewHtml(ensureUnsubscribeInHtml(html, includeUnsubscribe), previewLead),
    [html, includeUnsubscribe, previewLead],
  );

  return (
    <div className="flex h-full w-full min-h-0 flex-col bg-background">
      {/* Top Studio Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-5 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="w-52">
            <Select value={activeId} onValueChange={selectTemplate}>
              <SelectTrigger className="h-8 text-xs font-medium">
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
          <Button variant="outline" size="sm" onClick={handleNewTemplate}>
            <Plus className="h-3.5 w-3.5" /> New
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleDeleteTemplate}
            disabled={!activeTemplate}
            aria-label="Delete template"
          >
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </Button>
          <Separator orientation="vertical" className="h-5" />
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="h-8 w-56 text-sm font-semibold"
            placeholder="Template name..."
          />
        </div>

        <div className="flex items-center gap-2.5">
          <Tabs
            value={mode}
            onValueChange={(v) => {
              clearSelectedAnchorHighlight();
              const next = v as 'document' | 'code' | 'preview';
              if (next === 'code') {
                setHtml((prev) => formatHtml(prev));
              }
              setMode(next);
            }}
          >
            <TabsList className="h-8">
              <TabsTrigger value="document" className="h-6 px-2.5 text-xs">
                <FileText className="h-3.5 w-3.5" /> Document
              </TabsTrigger>
              <TabsTrigger value="code" className="h-6 px-2.5 text-xs">
                <Code2 className="h-3.5 w-3.5" /> HTML Code
              </TabsTrigger>
              <TabsTrigger value="preview" className="h-6 px-2.5 text-xs">
                <Eye className="h-3.5 w-3.5" /> Preview
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <Button size="sm" onClick={handleSave}>
            {savedNotice ? (
              <>
                <Check className="h-3.5 w-3.5" /> Saved
              </>
            ) : (
              <>
                <Save className="h-3.5 w-3.5" /> Save Template
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Subject Line & Unsubscribe Toggle Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/30 px-5 py-2.5">
        <div className="flex min-w-[280px] flex-1 items-center gap-2">
          <Label htmlFor="tpl-subject" className="shrink-0 text-xs font-semibold text-muted-foreground">
            Subject
          </Label>
          <Input
            id="tpl-subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="e.g. {Quick idea|Thought} for {{business_name}}"
            className="h-8 max-w-xl bg-background text-sm"
          />
        </div>

        <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1 text-xs">
          <Switch
            id="unsub-toggle"
            checked={includeUnsubscribe}
            onCheckedChange={handleToggleUnsubscribe}
          />
          <Label htmlFor="unsub-toggle" className="cursor-pointer text-xs font-medium">
            Bottom Unsubscribe Button
          </Label>
        </div>
      </div>

      {/* Mode 1: Rich Document Editor */}
      {mode === 'document' && (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Rich Formatting Toolbar */}
          <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border bg-card px-5 py-2">
            <div className="w-32">
              <Select defaultValue="p" onValueChange={(val) => exec('formatBlock', val)}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="Text style" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="p">Normal Text</SelectItem>
                  <SelectItem value="h1">Heading 1</SelectItem>
                  <SelectItem value="h2">Heading 2</SelectItem>
                  <SelectItem value="h3">Heading 3</SelectItem>
                  <SelectItem value="blockquote">Quote</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <Separator orientation="vertical" className="mx-1 h-5" />

            <Button variant="ghost" size="icon-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => exec('bold')} title="Bold">
              <Bold className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => exec('italic')} title="Italic">
              <Italic className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => exec('underline')} title="Underline">
              <Underline className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => exec('strikeThrough')} title="Strikethrough">
              <Strikethrough className="h-4 w-4" />
            </Button>

            <Separator orientation="vertical" className="mx-1 h-5" />

            <Button variant="ghost" size="icon-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => exec('justifyLeft')} title="Align Left">
              <AlignLeft className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => exec('justifyCenter')} title="Align Center">
              <AlignCenter className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => exec('justifyRight')} title="Align Right">
              <AlignRight className="h-4 w-4" />
            </Button>

            <Separator orientation="vertical" className="mx-1 h-5" />

            <Button variant="ghost" size="icon-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => exec('insertUnorderedList')} title="Bullet List">
              <List className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => exec('insertOrderedList')} title="Numbered List">
              <ListOrdered className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" onMouseDown={(e) => e.preventDefault()} onClick={() => exec('insertHorizontalRule')} title="Divider">
              <Minus className="h-4 w-4" />
            </Button>

            <Separator orientation="vertical" className="mx-1 h-5" />

            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-xs"
              onClick={() => {
                saveSelection();
                setLinkDialogOpen(true);
              }}
            >
              <Link2 className="h-3.5 w-3.5" /> Link
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-xs"
              onClick={() => {
                saveSelection();
                setCtaDialogOpen(true);
              }}
            >
              <MousePointerClick className="h-3.5 w-3.5" /> CTA Button
            </Button>

            {/* Quick Dropdown to Edit Any Existing Button/Link (including "View 2-Minute Audit") */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-8 px-2.5 text-xs">
                  <Pencil className="h-3.5 w-3.5" /> Edit Buttons &amp; Links ({detectedLinks.length})
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-72">
                <DropdownMenuLabel>Click any item to edit text &amp; URL</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {detectedLinks.length === 0 ? (
                  <div className="px-2 py-2 text-xs text-muted-foreground">
                    No buttons or links in this template yet.
                  </div>
                ) : (
                  detectedLinks.map((item) => (
                    <DropdownMenuItem
                      key={`${item.index}-${item.text}`}
                      onClick={() => selectLinkByIndex(item.index)}
                    >
                      <Badge variant={item.isButton ? 'default' : 'secondary'} className="text-[10px]">
                        {item.isButton ? 'CTA' : 'Link'}
                      </Badge>
                      <span className="truncate font-medium">{item.text}</span>
                    </DropdownMenuItem>
                  ))
                )}
              </DropdownMenuContent>
            </DropdownMenu>

            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImageFile(file);
                e.target.value = '';
              }}
            />
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-xs"
              onClick={() => {
                saveSelection();
                imageInputRef.current?.click();
              }}
            >
              <ImagePlus className="h-3.5 w-3.5" /> Image
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary" size="sm" className="h-8 px-2.5 text-xs">
                  <Tag className="h-3.5 w-3.5" /> Merge Tag
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuLabel>Insert Personalization</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {MERGE_TAGS.map((tag) => (
                  <DropdownMenuItem key={tag.token} onClick={() => insertHtmlAtCursor(tag.token)}>
                    <Sparkles className="h-3.5 w-3.5" />
                    <span className="flex-1">{tag.label}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">{tag.token}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* Selected Button / Link Live Inspector Bar */}
          {inspectorOpen && (
            <div className="flex shrink-0 flex-wrap items-end gap-3 border-b border-border bg-muted/60 px-5 py-3">
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Button / Link Text
                </Label>
                <Input
                  value={selText}
                  onChange={(e) => {
                    setSelText(e.target.value);
                    applyAnchorEdits({ text: e.target.value });
                  }}
                  className="h-8 w-48 bg-background text-xs"
                />
              </div>

              <div className="min-w-[240px] flex-1 space-y-1">
                <Label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Destination URL
                </Label>
                <Input
                  value={selHref}
                  onChange={(e) => {
                    setSelHref(e.target.value);
                    applyAnchorEdits({ href: e.target.value });
                  }}
                  className="h-8 bg-background font-mono text-xs"
                />
              </div>

              <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5">
                <Switch
                  id="sel-is-btn"
                  checked={selIsButton}
                  onCheckedChange={(checked) => {
                    setSelIsButton(checked);
                    applyAnchorEdits({ isButton: checked });
                  }}
                />
                <Label htmlFor="sel-is-btn" className="cursor-pointer text-xs">
                  CTA Button
                </Label>
              </div>

              {selIsButton && (
                <div className="flex items-center gap-2">
                  <div className="space-y-1">
                    <Label className="text-[11px] text-muted-foreground">Fill</Label>
                    <input
                      type="color"
                      value={selBg}
                      onChange={(e) => {
                        setSelBg(e.target.value);
                        applyAnchorEdits({ bg: e.target.value });
                      }}
                      className="block h-8 w-9 cursor-pointer rounded border border-input bg-background p-0.5"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] text-muted-foreground">Text</Label>
                    <input
                      type="color"
                      value={selTextColor}
                      onChange={(e) => {
                        setSelTextColor(e.target.value);
                        applyAnchorEdits({ textColor: e.target.value });
                      }}
                      className="block h-8 w-9 cursor-pointer rounded border border-input bg-background p-0.5"
                    />
                  </div>
                </div>
              )}

              <Button variant="destructive" size="sm" className="h-8" onClick={deleteSelectedAnchor}>
                <Trash2 className="h-3.5 w-3.5" /> Remove
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={clearSelectedAnchorHighlight}
                title="Close inspector"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          )}

          {/* Paper Canvas */}
          <div
            className="flex-1 overflow-y-auto bg-muted/40 p-6 md:p-10"
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingImage(true);
            }}
            onDragLeave={() => setIsDraggingImage(false)}
            onDrop={handleDropOnCanvas}
          >
            <div
              className={`mx-auto max-w-[680px] rounded-xl border bg-white p-8 text-neutral-900 shadow-sm transition-all md:p-12 ${
                isDraggingImage
                  ? 'border-2 border-dashed border-neutral-900 ring-4 ring-neutral-900/10'
                  : 'border-border'
              }`}
            >
              {isDraggingImage && (
                <div className="mb-4 rounded-lg bg-neutral-100 px-4 py-3 text-center text-sm font-medium text-neutral-900">
                  Drop image anywhere to insert it into your email
                </div>
              )}
              <div
                ref={editorRef}
                contentEditable
                suppressContentEditableWarning
                onInput={syncFromEditor}
                onKeyUp={saveSelection}
                onClick={handleCanvasClick}
                className="doc-editor-canvas text-[15px] leading-relaxed text-neutral-800"
              />
            </div>
            <p className="mt-4 text-center text-xs text-muted-foreground">
              Click any button or link in the email (like &ldquo;View 2-Minute Audit&rdquo;) to edit its text, URL, or color directly. Drag and drop images anywhere onto the page.
            </p>
          </div>
        </div>
      )}

      {/* Mode 2: Formatted HTML Code Editor (Pure Monochrome Neutral Dark) */}
      {mode === 'code' && (
        <div className="flex min-h-0 flex-1 flex-col bg-neutral-950 text-neutral-100">
          <div className="flex shrink-0 items-center justify-between border-b border-neutral-800 px-5 py-2.5">
            <div className="flex items-center gap-2 text-xs text-neutral-400">
              <Code2 className="h-4 w-4 text-neutral-200" />
              <span className="font-mono">email-template.html</span>
              <Badge variant="secondary" className="bg-neutral-800 text-neutral-200">
                {html.split('\n').length} lines
              </Badge>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleFormatCode}
                className="h-7 border-neutral-700 bg-neutral-900 text-xs text-neutral-100 hover:bg-neutral-800 hover:text-white"
              >
                <Wand2 className="h-3.5 w-3.5" /> Format HTML
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleCopyCode}
                className="h-7 border-neutral-700 bg-neutral-900 text-xs text-neutral-100 hover:bg-neutral-800 hover:text-white"
              >
                {copiedCode ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Copy
                  </>
                )}
              </Button>
            </div>
          </div>

          <textarea
            value={html}
            onChange={(e) => setHtml(e.target.value)}
            spellCheck={false}
            className="min-h-0 flex-1 resize-none bg-neutral-950 p-5 font-mono text-[13px] leading-6 text-neutral-100 focus:outline-none"
          />
        </div>
      )}

      {/* Mode 3: Live Personalized Preview */}
      {mode === 'preview' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-5 py-2.5">
            <div className="flex items-center gap-2.5">
              <Label className="text-xs text-muted-foreground">Preview as Contact:</Label>
              <Input aria-label="Search preview contacts" placeholder="Search contacts…" maxLength={200}
                className="h-8 w-40 text-xs" value={previewSearch} onChange={event => setPreviewSearch(event.target.value)} />
              {previewSearch.trim() && previewSearchStatus && <span role="status" className="text-xs">{previewSearchStatus}</span>}
              <div className="w-64">
                <Select value={previewLead?.id ?? ''} onValueChange={id => setSelectedPreviewContact(previewContacts.find(contact => contact.id === id))}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder="Choose contact" />
                  </SelectTrigger>
                  <SelectContent>
                    {previewContacts.map((l) => (
                      <SelectItem key={l.id} value={l.id}>
                        {l.firstName} {l.lastName} ({l.company || l.email})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-muted p-0.5">
              <Button size="sm" variant="outline" onClick={() => setPreviewDark(!previewDark)}>{previewDark ? 'Simulated dark' : 'Light preview'}</Button>
              <Button size="sm" variant={previewViewport === 'tablet' ? 'default' : 'ghost'} onClick={() => setPreviewViewport('tablet')}>Tablet</Button>
              <Button
                variant={previewViewport === 'desktop' ? 'default' : 'ghost'}
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => setPreviewViewport('desktop')}
              >
                <Monitor className="h-3.5 w-3.5" /> Desktop
              </Button>
              <Button
                variant={previewViewport === 'mobile' ? 'default' : 'ghost'}
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => setPreviewViewport('mobile')}
              >
                <Smartphone className="h-3.5 w-3.5" /> Mobile
              </Button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto bg-muted/40 p-6 md:p-10">
            <div
              style={previewDark ? {filter: "invert(1) hue-rotate(180deg)"} : undefined}
              className={`mx-auto rounded-xl border border-border bg-white text-neutral-900 shadow-sm transition-all ${
                previewViewport === 'mobile' ? 'max-w-[390px]' : previewViewport === 'tablet' ? 'max-w-[768px]' : 'max-w-[1024px]'
              }`}
            >
              <div className="border-b border-neutral-200 px-6 py-4">
                <div className="text-xs text-neutral-500">
                  To: {previewLead?.email ?? 'lead@example.com'}
                </div>
                <div className="mt-1 text-base font-semibold text-neutral-900">
                  {renderPreviewHtml(subject, previewLead)}
                </div>
              </div>
              <div
                className="doc-editor-canvas overflow-hidden break-words p-4 text-[15px] leading-relaxed text-neutral-800 md:p-8"
                dangerouslySetInnerHTML={{ __html: renderedPreview }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Insert Link Dialog */}
      <Dialog open={linkDialogOpen} onOpenChange={setLinkDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Insert Link</DialogTitle>
            <DialogDescription>
              Links are automatically wrapped with HMAC click-tracking redirects when sent.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="link-text">Display Text</Label>
              <Input
                id="link-text"
                value={linkText}
                onChange={(e) => setLinkText(e.target.value)}
                placeholder="View case study"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="link-url">URL</Label>
              <Input
                id="link-url"
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://example.com"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLinkDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (linkUrl.trim()) {
                  insertHtmlAtCursor(
                    `<a href="${linkUrl.trim()}" style="color:#171717;text-decoration:underline;">${linkText.trim() || linkUrl.trim()}</a>`,
                  );
                }
                setLinkText('');
                setLinkUrl('https://');
                setLinkDialogOpen(false);
              }}
            >
              Insert Link
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Insert CTA Button Dialog */}
      <Dialog open={ctaDialogOpen} onOpenChange={setCtaDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Insert CTA Button</DialogTitle>
            <DialogDescription>
              Creates an email-client-safe inline-styled button. Click it anytime to edit its text or URL.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="cta-label">Button Text</Label>
              <Input
                id="cta-label"
                value={ctaLabel}
                onChange={(e) => setCtaLabel(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cta-url">Destination URL</Label>
              <Input id="cta-url" value={ctaUrl} onChange={(e) => setCtaUrl(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cta-color">Button Color</Label>
              <div className="flex items-center gap-2">
                <input
                  id="cta-color"
                  type="color"
                  value={ctaColor}
                  onChange={(e) => setCtaColor(e.target.value)}
                  className="h-9 w-12 cursor-pointer rounded border border-input bg-background p-1"
                />
                <Input
                  value={ctaColor}
                  onChange={(e) => setCtaColor(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCtaDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                insertHtmlAtCursor(
                  `<p style="margin:18px 0;"><a href="${ctaUrl.trim()}" data-mailforge-cta="true" style="display:inline-block;padding:10px 22px;background-color:${ctaColor};color:#ffffff;border-radius:6px;text-decoration:none;font-weight:600;font-size:14px;">${ctaLabel.trim() || 'Learn More'}</a></p>`,
                );
                setCtaDialogOpen(false);
              }}
            >
              Insert Button
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
