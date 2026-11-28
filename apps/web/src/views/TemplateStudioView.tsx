import React, { useMemo, useState } from 'react';
import { Code2, Eye, Palette, Plus, Save } from 'lucide-react';
import { Badge, Button, Card, Input } from '../components/ui';
import {
  compileBlocksToHtml,
  MERGE_TAGS,
  SAMPLE_LEADS,
  type BlockType,
  type EmailBlock,
  type SavedTemplate,
} from '../features/templates/block-compiler';
import { VisualBlockEditor } from '../features/templates/VisualBlockEditor';

const INITIAL_BLOCKS: EmailBlock[] = [
  { id: 'b-1', type: 'heading', content: 'Quick performance audit for {{business_name}}' },
  {
    id: 'b-2',
    type: 'text',
    content:
      '{Hi|Hello|Hey} {{first_name | default: "there"}}, I reviewed <strong>{{domain}}</strong> and spotted 3 quick wins for your conversion rate.',
  },
  {
    id: 'b-3',
    type: 'button',
    content: 'View {{business_name}} Audit',
    url: 'https://agency.example.com/audit/{{business_slug}}',
  },
  { id: 'b-4', type: 'divider', content: '' },
  {
    id: 'b-5',
    type: 'text',
    content: 'Reply directly to this email if you want the full breakdown.',
  },
];

export function TemplateStudioView() {
  const [templates, setTemplates] = useState<SavedTemplate[]>([
    {
      id: 'tpl-1',
      name: 'Web Speed Audit v2',
      subject: '{Quick|Short} Core Web Vitals note for {{business_name}}',
      mode: 'visual',
      accentColor: '#2563eb',
      bgColor: '#f8fafc',
      blocks: INITIAL_BLOCKS,
      rawHtml: compileBlocksToHtml(INITIAL_BLOCKS, '#2563eb', '#f8fafc'),
    },
  ]);

  const [activeId, setActiveId] = useState('tpl-1');
  const [name, setName] = useState('Web Speed Audit v2');
  const [subject, setSubject] = useState('{Quick|Short} Core Web Vitals note for {{business_name}}');
  const [mode, setMode] = useState<'visual' | 'html'>('visual');
  const [accentColor, setAccentColor] = useState('#2563eb');
  const [bgColor, setBgColor] = useState('#f8fafc');
  const [blocks, setBlocks] = useState<EmailBlock[]>(INITIAL_BLOCKS);
  const [rawHtml, setRawHtml] = useState(() =>
    compileBlocksToHtml(INITIAL_BLOCKS, '#2563eb', '#f8fafc'),
  );
  const [sampleIdx, setSampleIdx] = useState(0);
  const [savedNotice, setSavedNotice] = useState(false);

  const activeHtml = mode === 'visual' ? compileBlocksToHtml(blocks, accentColor, bgColor) : rawHtml;
  const lead = SAMPLE_LEADS[sampleIdx];

  const renderedPreview = useMemo(() => {
    return activeHtml
      .replace(/\{([^{}|]+)\|[^}]+\}/g, '$1')
      .replace(/\{\{\s*first_name[^}]*\}\}/g, lead.first_name)
      .replace(/\{\{\s*business_name\s*\}\}/g, lead.business_name)
      .replace(/\{\{\s*business_slug\s*\}\}/g, lead.business_slug)
      .replace(/\{\{\s*domain\s*\}\}/g, lead.domain)
      .replace(/\{\{\s*website\s*\}\}/g, lead.website);
  }, [activeHtml, lead]);

  function switchMode(nextMode: 'visual' | 'html') {
    if (nextMode === 'html' && mode === 'visual') {
      setRawHtml(compileBlocksToHtml(blocks, accentColor, bgColor));
    }
    setMode(nextMode);
  }

  function addBlock(type: BlockType) {
    const defaults: Record<BlockType, Omit<EmailBlock, 'id'>> = {
      heading: { type: 'heading', content: 'New Heading for {{business_name}}' },
      text: {
        type: 'text',
        content: 'Write your personalized message for {{first_name | default: "there"}}...',
      },
      image: {
        type: 'image',
        content: 'Banner preview',
        url: 'https://placehold.co/560x180/1d4ed8/ffffff?text=Custom+Email+Header',
      },
      button: {
        type: 'button',
        content: 'Book a 10-Min Call',
        url: 'https://cal.example.com/{{business_slug}}',
      },
      divider: { type: 'divider', content: '' },
    };
    setBlocks((prev) => [...prev, { id: `b-${Date.now()}`, ...defaults[type] }]);
  }

  function moveBlock(idx: number, dir: -1 | 1) {
    const target = idx + dir;
    if (target < 0 || target >= blocks.length) return;
    const copy = [...blocks];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    setBlocks(copy);
  }

  function saveTemplate() {
    const compiled = mode === 'visual' ? compileBlocksToHtml(blocks, accentColor, bgColor) : rawHtml;
    const updated: SavedTemplate = {
      id: activeId,
      name,
      subject,
      mode,
      accentColor,
      bgColor,
      blocks,
      rawHtml: compiled,
    };
    setTemplates((prev) =>
      prev.some((t) => t.id === activeId)
        ? prev.map((t) => (t.id === activeId ? updated : t))
        : [updated, ...prev],
    );
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Template Studio</h1>
          <p className="text-sm text-slate-500">
            Visual block builder with spintax, colors, images, CTAs, and merge tags — or raw AI HTML
            code mode.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setActiveId(`tpl-${Date.now()}`);
              setName('Untitled Template');
              setBlocks(INITIAL_BLOCKS);
            }}
          >
            <Plus className="h-3.5 w-3.5" /> New
          </Button>
          <Button
            size="sm"
            variant={mode === 'visual' ? 'primary' : 'secondary'}
            onClick={() => switchMode('visual')}
          >
            <Palette className="h-3.5 w-3.5" /> Visual
          </Button>
          <Button
            size="sm"
            variant={mode === 'html' ? 'primary' : 'secondary'}
            onClick={() => switchMode('html')}
          >
            <Code2 className="h-3.5 w-3.5" /> Raw HTML
          </Button>
          <Button size="sm" onClick={saveTemplate}>
            <Save className="h-3.5 w-3.5" /> {savedNotice ? 'Saved!' : 'Save'}
          </Button>
        </div>
      </div>

      <Card className="p-4 space-y-3">
        <div className="grid gap-3 md:grid-cols-3">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Template Name" />
          <div className="md:col-span-2">
            <Input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject line with merge tags & {spintax|variants}"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {templates.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setActiveId(t.id);
                  setName(t.name);
                  setSubject(t.subject);
                  setMode(t.mode);
                  setAccentColor(t.accentColor);
                  setBgColor(t.bgColor);
                  setBlocks(t.blocks);
                  setRawHtml(t.rawHtml);
                }}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  t.id === activeId
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {t.name}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {MERGE_TAGS.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() =>
                  mode === 'html'
                    ? setRawHtml((prev) => `${prev}\n<p>${tag}</p>`)
                    : setBlocks((prev) => [...prev, { id: `b-${Date.now()}`, type: 'text', content: tag }])
                }
                className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[11px] text-blue-700 hover:bg-blue-100"
              >
                {tag}
              </button>
            ))}
          </div>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          {mode === 'visual' ? (
            <VisualBlockEditor
              blocks={blocks}
              accentColor={accentColor}
              bgColor={bgColor}
              onAccentChange={setAccentColor}
              onBgChange={setBgColor}
              onAddBlock={addBlock}
              onMoveBlock={moveBlock}
              onUpdateBlock={(id, patch) =>
                setBlocks((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)))
              }
              onDeleteBlock={(id) => setBlocks((prev) => prev.filter((b) => b.id !== id))}
            />
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Raw HTML / Paste AI-Generated Code
                </span>
                <Badge tone="blue">HTML Mode</Badge>
              </div>
              <textarea
                rows={18}
                value={rawHtml}
                onChange={(e) => setRawHtml(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-950 p-3 font-mono text-xs text-slate-100"
              />
            </div>
          )}
        </Card>

        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <Eye className="h-3.5 w-3.5 text-blue-600" /> Live Rendered Preview
            </span>
            <select
              value={sampleIdx}
              onChange={(e) => setSampleIdx(Number(e.target.value))}
              className="h-7 rounded border border-slate-200 bg-white px-2 text-xs"
            >
              {SAMPLE_LEADS.map((l, idx) => (
                <option key={l.label} value={idx}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <div className="text-xs text-slate-600">
            <strong>Subject:</strong>{' '}
            {subject
              .replace(/\{([^{}|]+)\|[^}]+\}/g, '$1')
              .replace(/\{\{\s*business_name\s*\}\}/g, lead.business_name)
              .replace(/\{\{\s*first_name[^}]*\}\}/g, lead.first_name)}
          </div>
          <div
            className="overflow-hidden rounded-lg border border-slate-200"
            dangerouslySetInnerHTML={{ __html: renderedPreview }}
          />
        </Card>
      </div>
    </div>
  );
}
