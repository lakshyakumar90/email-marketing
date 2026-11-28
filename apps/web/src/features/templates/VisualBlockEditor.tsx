import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  Image as ImageIcon,
  MousePointerClick,
  Trash2,
  Type,
} from 'lucide-react';
import { Badge, Button, Input } from '../../components/ui';
import type { BlockType, EmailBlock } from './block-compiler';

interface VisualBlockEditorProps {
  blocks: EmailBlock[];
  accentColor: string;
  bgColor: string;
  onAccentChange: (color: string) => void;
  onBgChange: (color: string) => void;
  onAddBlock: (type: BlockType) => void;
  onMoveBlock: (index: number, direction: -1 | 1) => void;
  onUpdateBlock: (id: string, patch: Partial<EmailBlock>) => void;
  onDeleteBlock: (id: string) => void;
}

export function VisualBlockEditor({
  blocks,
  accentColor,
  bgColor,
  onAccentChange,
  onBgChange,
  onAddBlock,
  onMoveBlock,
  onUpdateBlock,
  onDeleteBlock,
}: VisualBlockEditorProps) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="secondary" onClick={() => onAddBlock('heading')}>
            <Type className="h-3.5 w-3.5" /> Heading
          </Button>
          <Button size="sm" variant="secondary" onClick={() => onAddBlock('text')}>
            + Text
          </Button>
          <Button size="sm" variant="secondary" onClick={() => onAddBlock('image')}>
            <ImageIcon className="h-3.5 w-3.5" /> Image
          </Button>
          <Button size="sm" variant="secondary" onClick={() => onAddBlock('button')}>
            <MousePointerClick className="h-3.5 w-3.5" /> CTA Button
          </Button>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <label className="flex items-center gap-1">
            Accent
            <input
              type="color"
              value={accentColor}
              onChange={(e) => onAccentChange(e.target.value)}
              className="h-6 w-6 cursor-pointer rounded border border-slate-200"
            />
          </label>
          <label className="flex items-center gap-1">
            Canvas
            <input
              type="color"
              value={bgColor}
              onChange={(e) => onBgChange(e.target.value)}
              className="h-6 w-6 cursor-pointer rounded border border-slate-200"
            />
          </label>
        </div>
      </div>

      <div className="space-y-2.5">
        {blocks.map((block, idx) => (
          <div
            key={block.id}
            className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2"
          >
            <div className="flex items-center justify-between">
              <Badge tone="slate">{block.type.toUpperCase()}</Badge>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onMoveBlock(idx, -1)}
                  className="rounded p-1 text-slate-500 hover:bg-slate-200"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onMoveBlock(idx, 1)}
                  className="rounded p-1 text-slate-500 hover:bg-slate-200"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteBlock(block.id)}
                  className="rounded p-1 text-slate-500 hover:bg-red-100 hover:text-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {block.type !== 'divider' && (
              <Input
                value={block.content}
                onChange={(e) => onUpdateBlock(block.id, { content: e.target.value })}
                placeholder="Block text or label"
              />
            )}

            {(block.type === 'button' || block.type === 'image') && (
              <Input
                value={block.url ?? ''}
                onChange={(e) => onUpdateBlock(block.id, { url: e.target.value })}
                placeholder={block.type === 'image' ? 'Image URL' : 'CTA Link URL'}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
