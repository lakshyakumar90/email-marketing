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
  Plus,
  Save,
  Smartphone,
  Sparkles,
  Strikethrough,
  Tag,
  Underline,
  Wand2,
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
import {
  DEFAULT_UNSUBSCRIBE_FOOTER,
  useWorkspace,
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

/**
 * Clean, deterministic HTML formatter for Code Mode so email markup is always readable.
 */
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

export function TemplateStudioView() {
  const { templates, setTemplates, leads } = useWorkspace();
  const [activeId, setActiveId] = useState<string>(templates[0]?.id ?? '');
  const activeTemplate = templates.find((t) => t.id === activeId) ?? templates[0];

  const [name, setName] = useState(activeTemplate?.name ?? 'Untitled Template');
  const [subject, setSubject] = useState(activeTemplate?.subject ?? '');
  const [html, setHtml] = useState(activeTemplate?.htmlContent ?? '');
  const [mode, setMode] = useState<'document' | 'code' | 'preview'>('document');
  const [includeUnsubscribe, setIncludeUnsubscribe] = useState(true);
  const [previewLeadId, setPreviewLeadId] = useState<string>(leads[0]?.id ?? '');
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  // Dialogs for Link, CTA Button, and Image URL
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('https://');
  const [linkText, setLinkText] = useState('');

  const [ctaDialogOpen, setCtaDialogOpen] = useState(false);
  const [ctaLabel, setCtaLabel] = useState('Book a 15-Min Call');
  const [ctaUrl, setCtaUrl] = useState('https://mailforge.io/demo');
  const [ctaColor, setCtaColor] = useState('#2563eb');

  const editorRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  // Load selected template into editor
  const selectTemplate = (id: string) => {
    const found = templates.find((t) => t.id === id);
    if (!found) return;
    setActiveId(found.id);
    setName(found.name);
    setSubject(found.subject);
    setHtml(found.htmlContent);
    setIncludeUnsubscribe(
      found.htmlContent.includes('data-mailforge-unsubscribe') ||
        found.htmlContent.includes('{{unsubscribe_url}}'),
    );
  };

  // Sync HTML into contentEditable when switching back to document mode or changing template
  useEffect(() => {
    if (mode === 'document' && editorRef.current) {
      if (editorRef.current.innerHTML !== html) {
        editorRef.current.innerHTML = html;
      }
    }
  }, [mode, activeId]);

  const syncFromEditor = () => {
    if (editorRef.current) {
      setHtml(editorRef.current.innerHTML);
    }
  };

  const exec = (command: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    syncFromEditor();
  };

  const insertHtmlAtCursor = (snippet: string) => {
    if (mode === 'document' && editorRef.current) {
      editorRef.current.focus();
      document.execCommand('insertHTML', false, snippet);
      syncFromEditor();
    } else {
      setHtml((prev) => `${prev}\n${snippet}`);
    }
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

  const handleSave = () => {
    const finalHtml = ensureUnsubscribeInHtml(html, includeUnsubscribe);
    setHtml(finalHtml);
    if (activeTemplate) {
      setTemplates((prev) =>
        prev.map((t) =>
          t.id === activeTemplate.id
            ? {
                ...t,
                name: name.trim() || 'Untitled Template',
                subject: subject.trim(),
                htmlContent: finalHtml,
                updatedAt: new Date().toISOString().slice(0, 10),
              }
            : t,
        ),
      );
    }
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleNewTemplate = () => {
    const created: TemplateRecord = {
      id: `tpl-${Date.now()}`,
      name: `New Email Template ${templates.length + 1}`,
      subject: 'Quick note for {{business_name}}',
      htmlContent: `<h1>Hello {{first_name | default: "there"}},</h1>
<p>Start typing your email here — format headings, bold/italic text, lists, or drag and drop images directly onto the page.</p>
${DEFAULT_UNSUBSCRIBE_FOOTER}`,
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    setTemplates((prev) => [created, ...prev]);
    setActiveId(created.id);
    setName(created.name);
    setSubject(created.subject);
    setHtml(created.htmlContent);
    setIncludeUnsubscribe(true);
    setMode('document');
  };

  const handleFormatCode = () => {
    setHtml((prev) => formatHtml(prev));
  };

  const handleCopyCode = () => {
    navigator.clipboard?.writeText(formatHtml(html)).catch(() => {});
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const previewLead = useMemo(
    () => leads.find((l) => l.id === previewLeadId) ?? leads[0],
    [leads, previewLeadId],
  );

  const renderedPreview = useMemo(
    () => renderPreviewHtml(ensureUnsubscribeInHtml(html, includeUnsubscribe), previewLead),
    [html, includeUnsubscribe, previewLead],
  );

  const formattedCodeValue = mode === 'code' ? html : formatHtml(html);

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

        <div className="flex items-center gap-2.5">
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
      </div>

      {/* Mode 1: Google Docs-Style Rich Document Editor */}
      {mode === 'document' && (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Rich Formatting Toolbar */}
          <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border bg-card px-5 py-2">
            <div className="w-32">
              <Select
                defaultValue="p"
                onValueChange={(val) => exec('formatBlock', val)}
              >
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

            <Button variant="ghost" size="icon-sm" onClick={() => exec('bold')} title="Bold">
              <Bold className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => exec('italic')} title="Italic">
              <Italic className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => exec('underline')} title="Underline">
              <Underline className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => exec('strikeThrough')}
              title="Strikethrough"
            >
              <Strikethrough className="h-4 w-4" />
            </Button>

            <Separator orientation="vertical" className="mx-1 h-5" />

            <Button variant="ghost" size="icon-sm" onClick={() => exec('justifyLeft')} title="Align Left">
              <AlignLeft className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => exec('justifyCenter')} title="Align Center">
              <AlignCenter className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => exec('justifyRight')} title="Align Right">
              <AlignRight className="h-4 w-4" />
            </Button>

            <Separator orientation="vertical" className="mx-1 h-5" />

            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => exec('insertUnorderedList')}
              title="Bullet List"
            >
              <List className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => exec('insertOrderedList')}
              title="Numbered List"
            >
              <ListOrdered className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => exec('insertHorizontalRule')}
              title="Divider"
            >
              <Minus className="h-4 w-4" />
            </Button>

            <Separator orientation="vertical" className="mx-1 h-5" />

            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-xs"
              onClick={() => setLinkDialogOpen(true)}
            >
              <Link2 className="h-3.5 w-3.5" /> Link
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-xs"
              onClick={() => setCtaDialogOpen(true)}
            >
              <MousePointerClick className="h-3.5 w-3.5" /> CTA Button
            </Button>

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
              onClick={() => imageInputRef.current?.click()}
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
                  <DropdownMenuItem
                    key={tag.token}
                    onClick={() => insertHtmlAtCursor(tag.token)}
                  >
                    <Sparkles className="h-3.5 w-3.5 text-primary" />
                    <span className="flex-1">{tag.label}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">{tag.token}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* Paper-Like Document Canvas with Image Drag & Drop */}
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
              className={`mx-auto max-w-[680px] rounded-xl border bg-white p-8 text-slate-900 shadow-sm transition-all md:p-12 ${
                isDraggingImage
                  ? 'border-2 border-dashed border-primary ring-4 ring-primary/15'
                  : 'border-border'
              }`}
            >
              {isDraggingImage && (
                <div className="mb-4 rounded-lg bg-primary/10 px-4 py-3 text-center text-sm font-medium text-primary">
                  Drop image anywhere to insert it into your email
                </div>
              )}
              <div
                ref={editorRef}
                contentEditable
                suppressContentEditableWarning
                onInput={syncFromEditor}
                className="doc-editor-canvas text-[15px] leading-relaxed text-slate-800"
              />
            </div>
            <p className="mt-4 text-center text-xs text-muted-foreground">
              Tip: Drag and drop any PNG/JPG image directly onto the document page, or switch to HTML Code mode for full markup control.
            </p>
          </div>
        </div>
      )}

      {/* Mode 2: Formatted HTML Code Editor */}
      {mode === 'code' && (
        <div className="flex min-h-0 flex-1 flex-col bg-slate-950 text-slate-100">
          <div className="flex shrink-0 items-center justify-between border-b border-slate-800 px-5 py-2.5">
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Code2 className="h-4 w-4 text-blue-400" />
              <span className="font-mono">email-template.html</span>
              <Badge variant="secondary" className="bg-slate-800 text-slate-300">
                {formattedCodeValue.split('\n').length} lines
              </Badge>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleFormatCode}
                className="h-7 border-slate-700 bg-slate-900 text-xs text-slate-200 hover:bg-slate-800 hover:text-white"
              >
                <Wand2 className="h-3.5 w-3.5" /> Format HTML
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleCopyCode}
                className="h-7 border-slate-700 bg-slate-900 text-xs text-slate-200 hover:bg-slate-800 hover:text-white"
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
            className="min-h-0 flex-1 resize-none bg-slate-950 p-5 font-mono text-[13px] leading-6 text-slate-100 focus:outline-none"
          />
        </div>
      )}

      {/* Mode 3: Live Personalized Preview */}
      {mode === 'preview' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-5 py-2.5">
            <div className="flex items-center gap-2.5">
              <Label className="text-xs text-muted-foreground">Preview as Lead:</Label>
              <div className="w-64">
                <Select value={previewLeadId} onValueChange={setPreviewLeadId}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder="Choose lead" />
                  </SelectTrigger>
                  <SelectContent>
                    {leads.map((l) => (
                      <SelectItem key={l.id} value={l.id}>
                        {l.firstName} {l.lastName} ({l.company || l.email})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-border bg-muted p-0.5">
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
              className={`mx-auto rounded-xl border border-border bg-white text-slate-900 shadow-sm transition-all ${
                previewViewport === 'mobile' ? 'max-w-[390px]' : 'max-w-[680px]'
              }`}
            >
              <div className="border-b border-slate-200 px-6 py-4">
                <div className="text-xs text-slate-500">
                  To: {previewLead?.email ?? 'lead@example.com'}
                </div>
                <div className="mt-1 text-base font-semibold text-slate-900">
                  {renderPreviewHtml(subject, previewLead)}
                </div>
              </div>
              <div
                className="doc-editor-canvas p-6 text-[15px] leading-relaxed text-slate-800 md:p-8"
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
                    `<a href="${linkUrl.trim()}" style="color:#2563eb;text-decoration:underline;">${linkText.trim() || linkUrl.trim()}</a>`,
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
              Creates an email-client-safe inline-styled button.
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
                  `<p style="margin:18px 0;"><a href="${ctaUrl.trim()}" style="display:inline-block;padding:10px 22px;background-color:${ctaColor};color:#ffffff;border-radius:6px;text-decoration:none;font-weight:600;font-size:14px;">${ctaLabel.trim() || 'Learn More'}</a></p>`,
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
