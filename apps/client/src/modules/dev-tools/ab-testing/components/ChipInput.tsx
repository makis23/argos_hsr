// apps/client/src/modules/dev-tools/ab-testing/components/ChipInput.tsx
import React, { useState, useRef } from 'react';
import { X, Info, Upload, AlertTriangle, AlertCircle } from 'lucide-react';
import { tokens } from '../tokens';
import { useHover } from '../hooks';
import { Modal, ModalBtn } from './Modal';

interface Delimiter {
  char: string;
  name: string;
}

interface ParseResult {
  ids: string[];
  delimiter: string;
  headerDetected: boolean;
  headerValue: string;
  duplicatesRemoved: number;
  isMultiColumn: boolean;
  skipped: number;
  hasInconsistentFormatting: boolean;
}

interface ParseError {
  type: 'wrongType' | 'empty' | 'noIds' | 'tooLarge';
  rowCount?: number;
}

interface ChipInputProps {
  value: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
  tooltipText?: string;
  allowBulkUpload?: boolean;
}

const DELIMITERS: Delimiter[] = [
  { char: '\n', name: 'line break' },
  { char: ',',  name: 'comma' },
  { char: ';',  name: 'semicolon' },
  { char: '\t', name: 'tab' },
];

function applyCommonProcessing(rows: string[]): Omit<ParseResult, 'delimiter' | 'isMultiColumn' | 'skipped'> {
  let out = rows;
  let headerDetected = false;
  let headerValue = '';
  if (out.length > 0 && /^[a-zA-Z\s_\-]+$/.test(out[0] ?? '')) {
    headerDetected = true;
    headerValue = out[0] ?? '';
    out = out.slice(1);
  }
  const seen = new Set<string>();
  const unique: string[] = [];
  let duplicatesRemoved = 0;
  for (const r of out) {
    if (seen.has(r)) duplicatesRemoved++;
    else { seen.add(r); unique.push(r); }
  }
  const hasAllDigit = unique.some(id => /^\d+$/.test(id));
  const hasAlpha    = unique.some(id => /[a-zA-Z]/.test(id));
  return { ids: unique, headerDetected, headerValue, duplicatesRemoved, hasInconsistentFormatting: hasAllDigit && hasAlpha };
}

function parseText(text: string): ParseResult | null {
  const delim = DELIMITERS.find(d => text.includes(d.char));
  if (!delim) return null;
  const rows = text.split(delim.char).map(r => r.trim()).filter(Boolean);
  return { ...applyCommonProcessing(rows), delimiter: delim.name, isMultiColumn: false, skipped: 0 };
}

function parseCSVContent(text: string): ParseResult {
  const rawLines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const hasSemicolon = rawLines.some(l => l.includes(';'));
  const hasComma     = rawLines.some(l => l.includes(','));
  const colSep       = hasSemicolon ? ';' : (hasComma ? ',' : null);
  const isMultiColumn = colSep !== null;
  const rows: string[] = [];
  let skipped = 0;
  for (const line of rawLines) {
    try {
      const raw = isMultiColumn ? (line.split(colSep)[0] ?? '') : line;
      const val = raw.trim().replace(/^["']|["']$/g, '');
      if (val) rows.push(val);
      else skipped++;
    } catch { skipped++; }
  }
  return { ...applyCommonProcessing(rows), delimiter: 'line break', isMultiColumn, skipped };
}

function InfoIcon({ text }: { text: string }) {
  const [visible, setVisible] = useState(false);
  return (
    <div style={{ position: 'relative', display: 'inline-flex' }}>
      <Info
        size={16} strokeWidth={1.75}
        style={{ cursor: 'pointer', color: tokens.textSecondary }}
        onMouseEnter={() => setVisible(true)}
        onMouseLeave={() => setVisible(false)}
      />
      {visible && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 6px)', right: 0,
          background: tokens.textPrimary, color: '#ffffff',
          borderRadius: tokens.radius.md, padding: '6px 10px',
          fontFamily: tokens.fontUI, fontSize: tokens.fontSize.hint,
          fontWeight: tokens.fontWeight.regular, maxWidth: '240px',
          zIndex: 10, whiteSpace: 'normal', lineHeight: 1.5,
          pointerEvents: 'none', width: 'max-content',
        }}>
          <div style={{
            position: 'absolute', top: '-5px', right: '6px',
            width: 0, height: 0,
            borderLeft: '5px solid transparent', borderRight: '5px solid transparent',
            borderBottom: `5px solid ${tokens.textPrimary}`,
          }} />
          {text}
        </div>
      )}
    </div>
  );
}

function UploadLink({ onClick }: { onClick: () => void }) {
  const [hov, hovProps] = useHover();
  return (
    <button
      {...hovProps} onClick={onClick}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: '4px',
        background: 'none', border: 'none', padding: 0,
        fontFamily: tokens.fontUI, fontSize: tokens.fontSize.sm,
        fontWeight: tokens.fontWeight.medium, color: tokens.accentBlue,
        cursor: 'pointer', textDecoration: hov ? 'underline' : 'none',
      }}
    >
      <Upload style={{ color: tokens.accentBlue }} size={13} strokeWidth={2} />
      Upload CSV
    </button>
  );
}

function WarningBanner({ icon: Icon, text }: { icon: React.ElementType; text: string }) {
  return (
    <div style={{
      background: 'rgb(var(--ds-brand-warning) / 0.08)', border: '1px solid rgb(var(--ds-brand-warning) / 0.3)',
      borderRadius: tokens.radius.md, padding: '8px 12px',
      display: 'flex', alignItems: 'flex-start', gap: '8px',
    }}>
      <Icon size={14} strokeWidth={2} style={{ flexShrink: 0, marginTop: '1px', color: tokens.warningAmber }} />
      <span style={{ fontFamily: tokens.fontUI, fontSize: tokens.fontSize.sm, color: tokens.warningAmber, lineHeight: 1.5 }}>
        {text}
      </span>
    </div>
  );
}

function PreviewModal({ result, onCancel, onConfirm }: { result: ParseResult; onCancel: () => void; onConfirm: () => void }) {
  const { ids, delimiter, headerDetected, headerValue, duplicatesRemoved, isMultiColumn, skipped, hasInconsistentFormatting } = result;
  const preview = ids.slice(0, 10);
  const more = ids.length - 10;
  const hasWarnings = headerDetected || duplicatesRemoved > 0 || isMultiColumn || skipped > 0 || hasInconsistentFormatting;

  return (
    <Modal
      title="Review Product IDs"
      onClose={onCancel}
      actionsStyle={{ justifyContent: 'space-between' }}
      actions={
        <>
          <ModalBtn onClick={onCancel}>Cancel</ModalBtn>
          <ModalBtn variant="primary" onClick={onConfirm}>
            Add {ids.length} ID{ids.length !== 1 ? 's' : ''}
          </ModalBtn>
        </>
      }
    >
      <p style={{ fontFamily: tokens.fontUI, fontSize: tokens.fontSize.base, color: tokens.textSecondary }}>
        We found {ids.length} product ID{ids.length !== 1 ? 's' : ''} using {delimiter} separation.
      </p>

      {hasWarnings && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {headerDetected && (
            <WarningBanner icon={AlertTriangle}
              text={`We detected a possible header row "${headerValue}" and excluded it. Confirm this is correct.`} />
          )}
          {duplicatesRemoved > 0 && (
            <WarningBanner icon={AlertTriangle}
              text={`${duplicatesRemoved} duplicate ID${duplicatesRemoved !== 1 ? 's were' : ' was'} removed.`} />
          )}
          {isMultiColumn && (
            <WarningBanner icon={AlertTriangle}
              text="This file has multiple columns. We read the first column only. If your IDs are in a different column, export a single-column list and try again." />
          )}
          {skipped > 0 && (
            <WarningBanner icon={AlertTriangle}
              text={`${skipped} row${skipped !== 1 ? 's' : ''} couldn't be read and ${skipped !== 1 ? 'were' : 'was'} skipped.`} />
          )}
          {hasInconsistentFormatting && (
            <WarningBanner icon={AlertTriangle}
              text="Some IDs look different from others. Please review the list below before confirming." />
          )}
        </div>
      )}

      <p style={{ fontFamily: tokens.fontUI, fontSize: tokens.fontSize.sm, fontWeight: tokens.fontWeight.semibold, color: tokens.textPrimary }}>
        First {Math.min(10, ids.length)} ID{Math.min(10, ids.length) !== 1 ? 's' : ''}
      </p>
      <div style={{
        maxHeight: '200px', overflowY: 'auto',
        border: `1px solid ${tokens.border}`, borderRadius: tokens.radius.lg, padding: '8px',
      }}>
        {preview.map((id, i) => (
          <div key={id + i} style={{
            padding: '4px 8px',
            borderBottom: (i < preview.length - 1 || more > 0) ? `1px solid ${tokens.pageBg}` : 'none',
            fontFamily: tokens.fontUI, fontSize: tokens.fontSize.sm, color: tokens.textPrimary,
          }}>
            {id}
          </div>
        ))}
        {more > 0 && (
          <div style={{
            padding: '4px 8px',
            fontFamily: tokens.fontUI, fontSize: tokens.fontSize.sm,
            color: tokens.textSecondary, fontStyle: 'italic',
          }}>
            ...and {more} more
          </div>
        )}
      </div>
    </Modal>
  );
}

const ERROR_MSG: Record<string, string> = {
  wrongType: 'Only .csv or .txt files are supported. Please export your list as a CSV and try again.',
  empty:     'This file appears to be empty or unreadable. Please check the file and try again.',
  noIds:     "We couldn't find any recognisable product IDs in what you pasted. Check the format and try again.",
};

function ErrorModal({ error, onClose }: { error: ParseError; onClose: () => void }) {
  const msg = error.type === 'tooLarge'
    ? `This list contains ${(error.rowCount ?? 0).toLocaleString()} IDs which exceeds the limit of 5,000. Consider narrowing your selection before importing.`
    : ERROR_MSG[error.type] ?? '';
  return (
    <Modal
      title="Could not import IDs"
      onClose={onClose}
      actionsStyle={{ justifyContent: 'flex-end' }}
      actions={<ModalBtn onClick={onClose}>Got it</ModalBtn>}
    >
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', padding: '8px 0 4px' }}>
        <AlertCircle size={20} strokeWidth={2} style={{ marginBottom: '12px', color: tokens.dangerRed }} />
        <p style={{ fontFamily: tokens.fontUI, fontSize: tokens.fontSize.base, color: tokens.textSecondary, lineHeight: 1.6 }}>
          {msg}
        </p>
      </div>
    </Modal>
  );
}

export default function ChipInput({ value, onChange, placeholder, tooltipText, allowBulkUpload }: ChipInputProps) {
  const [inputVal, setInputVal] = useState('');
  const [focused, setFocused] = useState(false);
  const [parseResult, setParseResult] = useState<ParseResult | null>(null);
  const [error, setError] = useState<ParseError | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function addChip() {
    const val = inputVal.trim();
    if (val && !value.includes(val)) onChange([...value, val]);
    setInputVal('');
    inputRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') { e.preventDefault(); addChip(); }
    else if (e.key === 'Backspace' && inputVal === '') onChange(value.slice(0, -1));
  }

  function handlePaste(e: React.ClipboardEvent<HTMLInputElement>) {
    if (!allowBulkUpload) return;
    const text = e.clipboardData.getData('text');
    const result = parseText(text);
    if (!result) return;
    e.preventDefault();
    if (result.ids.length === 0) { setError({ type: 'noIds' }); return; }
    setParseResult(result);
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const ext = file.name.split('.').pop()?.toLowerCase();
    if (ext !== 'csv' && ext !== 'txt') { setError({ type: 'wrongType' }); return; }
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result as string | null;
      if (!text?.trim()) { setError({ type: 'empty' }); return; }
      const result = parseCSVContent(text);
      if (result.ids.length > 5000) { setError({ type: 'tooLarge', rowCount: result.ids.length }); return; }
      if (result.ids.length === 0) { setError({ type: 'noIds' }); return; }
      setParseResult(result);
    };
    reader.onerror = () => setError({ type: 'empty' });
    reader.readAsText(file);
  }

  function confirmAdd() {
    if (!parseResult) return;
    const merged = [...value];
    for (const id of parseResult.ids) {
      if (!merged.includes(id)) merged.push(id);
    }
    onChange(merged);
    setParseResult(null);
  }

  return (
    <>
      <div style={{ width: '100%' }}>
        {allowBulkUpload && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '4px' }}>
            <UploadLink onClick={() => fileInputRef.current?.click()} />
          </div>
        )}

        <div
          style={{ position: 'relative', width: '100%' }}
          onFocus={() => setFocused(true)}
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}
        >
          <div
            onClick={() => inputRef.current?.focus()}
            style={{
              minHeight: '36px',
              border: `1px solid ${focused ? tokens.accentBlue : tokens.border}`,
              borderRadius: tokens.radius.lg,
              padding: tooltipText ? '6px 34px 6px 10px' : '6px 10px',
              background: tokens.surfaceBg,
              display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center',
              boxSizing: 'border-box', cursor: 'text',
              transition: 'border-color 150ms',
            }}
          >
            {value.map((chip, i) => (
              <div key={chip + i} style={{
                display: 'inline-flex', alignItems: 'center',
                background: 'rgb(var(--ds-brand-primary) / 0.08)',
                border: '1px solid rgb(var(--ds-brand-primary) / 0.3)',
                borderRadius: tokens.radius.sm,
                padding: '2px 8px',
                fontFamily: tokens.fontUI, fontSize: tokens.fontSize.sm,
                fontWeight: tokens.fontWeight.medium, color: tokens.accentBlue,
                flexShrink: 0,
              }}>
                {chip}
                <button
                  onClick={(e) => { e.stopPropagation(); onChange(value.filter((_, j) => j !== i)); }}
                  style={{ display: 'flex', alignItems: 'center', background: 'none', border: 'none', cursor: 'pointer', padding: 0, marginLeft: '4px' }}
                >
                  <X style={{ color: tokens.accentBlue }} size={12} strokeWidth={2} />
                </button>
              </div>
            ))}
            <input
              ref={inputRef}
              value={inputVal}
              onChange={e => setInputVal(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={value.length === 0 ? placeholder : ''}
              style={{
                border: 'none', background: 'none', outline: 'none',
                minWidth: '120px', flex: 1,
                fontFamily: tokens.fontUI, fontSize: tokens.fontSize.base,
                fontWeight: tokens.fontWeight.regular, color: tokens.textPrimary,
                padding: 0,
              }}
            />
          </div>
          {tooltipText && (
            <div style={{ position: 'absolute', right: '10px', top: '10px' }}>
              <InfoIcon text={tooltipText} />
            </div>
          )}
        </div>

        {allowBulkUpload && (
          <input ref={fileInputRef} type="file" accept=".csv,.txt" style={{ display: 'none' }} onChange={handleFileChange} />
        )}
      </div>

      {parseResult && (
        <PreviewModal result={parseResult} onCancel={() => setParseResult(null)} onConfirm={confirmAdd} />
      )}
      {error && (
        <ErrorModal error={error} onClose={() => setError(null)} />
      )}
    </>
  );
}
