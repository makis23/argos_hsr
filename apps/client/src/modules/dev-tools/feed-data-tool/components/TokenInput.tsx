// apps/client/src/modules/dev-tools/feed-data-tool/components/TokenInput.tsx

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { X, Plus } from 'lucide-react';
import { getImportColor } from '../utils/importColors';
import { FieldSourceMap } from '../utils/fieldSources';
import { fieldPlaceholderRegex, TokenSegment } from '@argos/types';


interface TokenInputProps {
  value: TokenSegment[];
  onChange: (segments: TokenSegment[]) => void;
  availableFields: string[];
  fieldSources?: FieldSourceMap;
  placeholder?: string;
  formatFieldName?: (field: string) => string;
}

/**
 * Parses a serialized string with {{fieldName}} placeholders into TokenSegments
 */
export function parseTokenString(str: string): TokenSegment[] {
  if (!str) return [];
  
  const segments: TokenSegment[] = [];
  const regex = fieldPlaceholderRegex('g');
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(str)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: str.slice(lastIndex, match.index) });
    }
    segments.push({ type: 'field', value: match[1]! });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < str.length) {
    segments.push({ type: 'text', value: str.slice(lastIndex) });
  }

  return segments;
}

/**
 * A contentEditable writes a trailing or pasted space as &nbsp; (U+00A0), and
 * textContent hands it back verbatim — so a rule typed as "Mini Sticks - "
 * silently stores a character that looks like a space but never matches one.
 * Fold the non-breaking space family back to a plain space on the way out.
 * Lookalike dashes and quotes are left alone: those are real characters a user
 * may want, and LiteralText already flags them in the rule list.
 */
const NBSP_FAMILY = /[\u00a0\u202f\u2007]/g;

/**
 * Serializes TokenSegments back to a string with {{fieldName}} placeholders.
 * Normalizing here rather than in htmlToSegments keeps the editor's sync effect
 * comparing like with like, so the caret never jumps mid-typing.
 */
export function serializeTokens(segments: TokenSegment[]): string {
  return segments
    .map(seg => (seg.type === 'field' ? `{{${seg.value}}}` : seg.value.replace(NBSP_FAMILY, ' ')))
    .join('');
}

/**
 * Width of the field picker popover. The open-handler clamps the popover inside
 * its container using this same number, so the two must never drift — a literal
 * in one place and a class in the other is how the list ended up narrower than
 * the names it had to show.
 */
const FIELD_PICKER_WIDTH_PX = 320;

const TokenInput: React.FC<TokenInputProps> = ({
  value,
  onChange,
  availableFields,
  fieldSources,
  placeholder = 'Enter value...',
  formatFieldName = (f) => f,
}) => {
  const [showFieldPicker, setShowFieldPicker] = useState(false);
  const [fieldSearch, setFieldSearch] = useState('');
  const [pickerPosition, setPickerPosition] = useState<{ top: number; left: number } | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const savedSelectionRef = useRef<{ node: Node; offset: number } | null>(null);

  // Close picker when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        pickerRef.current && 
        !pickerRef.current.contains(e.target as Node) &&
        !(e.target as Element)?.closest?.('[data-field-picker-trigger]')
      ) {
        setShowFieldPicker(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Matches FieldSelect's predicate: name, source import name, and the raw key.
  // Searching by the import a field came from is the fastest way to
  // disambiguate two columns that share a name.
  const filteredFields = availableFields.filter(f => {
    const q = fieldSearch.toLowerCase().trim();
    if (!q) return true;
    const src = fieldSources?.[f];
    const importNames = src
      ? (src.sources ?? []).map(s => s.importName).join(' ') || src.importName
      : '';
    return (
      formatFieldName(f).toLowerCase().includes(q) ||
      importNames.toLowerCase().includes(q) ||
      f.toLowerCase().includes(q)
    );
  });

  const buildFieldChipHtml = useCallback((fieldName: string): string => {
    let src = fieldSources?.[fieldName];
    if (!src && fieldSources) {
      const matchKey = Object.keys(fieldSources).find(
        (k) => fieldSources[k]?.rawName === fieldName
      );
      if (matchKey) src = fieldSources[matchKey];
    }
    const color = src ? getImportColor(src.colorIndex) : null;
    const dotHtml = color
      ? `<span class="inline-block w-1.5 h-1.5 rounded-full mr-1 ${color.dot}" aria-hidden="true"></span>`
      : '';
    const sourceHtml = src
      ? `<span class="ml-1 text-text-caption dark:text-text-caption-dark font-normal text-body-xs">· ${src.importName}</span>`
      : '';
    return `<span contenteditable="false" data-field="${fieldName}" class="inline-flex items-center gap-0.5 px-1.5 py-0.5 mx-0.5 bg-brand-primary/10 dark:bg-brand-primary/20 text-brand-primary dark:text-brand-primary-dark rounded text-body-sm font-medium font-inter align-baseline select-none">${dotHtml}${formatFieldName(fieldName)}${sourceHtml}<button type="button" data-remove-field="${fieldName}" class="ml-0.5 hover:bg-brand-primary/20 rounded-sm leading-none" tabindex="-1">x</button></span>`;
  }, [formatFieldName, fieldSources]);

  // Convert segments to HTML for contentEditable
  const segmentsToHtml = useCallback((segs: TokenSegment[]): string => {
    if (segs.length === 0) return '';
    return segs.map(seg => {
      if (seg.type === 'field') {
        return buildFieldChipHtml(seg.value);
      }
      // Escape HTML in text
      return seg.value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }).join('');
  }, [buildFieldChipHtml]);

  // Parse HTML back to segments
  const htmlToSegments = useCallback((container: HTMLElement): TokenSegment[] => {
    const segments: TokenSegment[] = [];
    
    const processNode = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent || '';
        if (text) {
          segments.push({ type: 'text', value: text });
        }
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        const fieldName = el.getAttribute('data-field');
        if (fieldName) {
          segments.push({ type: 'field', value: fieldName });
        } else if (el.tagName === 'BR') {
          // Ignore line breaks
        } else {
          // Process children
          el.childNodes.forEach(processNode);
        }
      }
    };

    container.childNodes.forEach(processNode);
    
    // Consolidate adjacent text segments
    const consolidated: TokenSegment[] = [];
    for (const seg of segments) {
      if (seg.type === 'text' && consolidated.length > 0 && consolidated[consolidated.length - 1]!.type === 'text') {
        consolidated[consolidated.length - 1]!.value += seg.value;
      } else if (seg.type === 'text' && seg.value === '') {
        // Skip empty text
      } else {
        consolidated.push(seg);
      }
    }
    
    return consolidated;
  }, []);

  // Sync HTML to editor when value changes externally
  useEffect(() => {
    if (editorRef.current) {
      const currentSegments = htmlToSegments(editorRef.current);
      const currentSerialized = serializeTokens(currentSegments);
      const newSerialized = serializeTokens(value);
      
      if (currentSerialized !== newSerialized) {
        editorRef.current.innerHTML = segmentsToHtml(value);
      }
    }
  }, [value, segmentsToHtml, htmlToSegments]);

  const handleInput = () => {
    if (editorRef.current) {
      const newSegments = htmlToSegments(editorRef.current);
      onChange(newSegments);
    }
  };

  const handleClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    const removeButton = target.closest('[data-remove-field]');
    if (removeButton) {
      e.preventDefault();
      e.stopPropagation();
      const fieldToRemove = removeButton.getAttribute('data-remove-field');
      const fieldSpan = target.closest('[data-field]');
      if (fieldSpan && editorRef.current) {
        fieldSpan.remove();
        handleInput();
      }
    }
  };

  const saveSelection = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current) {
      const range = sel.getRangeAt(0);
      if (editorRef.current.contains(range.startContainer)) {
        savedSelectionRef.current = {
          node: range.startContainer,
          offset: range.startOffset
        };
      }
    }
  };

  const handleOpenPicker = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    
    saveSelection();
    
    // Position picker near the button
    const button = e.currentTarget as HTMLElement;
    const rect = button.getBoundingClientRect();
    const containerRect = editorRef.current?.parentElement?.getBoundingClientRect();
    
    if (containerRect) {
      setPickerPosition({
        top: rect.bottom - containerRect.top + 4,
        left: Math.min(rect.left - containerRect.left, containerRect.width - FIELD_PICKER_WIDTH_PX)
      });
    }
    
    setShowFieldPicker(true);
    setFieldSearch('');
  };

  const insertFieldAtCursor = (fieldName: string) => {
    if (!editorRef.current) return;

    const fieldHtml = buildFieldChipHtml(fieldName);

    editorRef.current.focus();
    
    const sel = window.getSelection();
    let range: Range;

    // Try to restore saved selection
    if (savedSelectionRef.current && editorRef.current.contains(savedSelectionRef.current.node)) {
      range = document.createRange();
      try {
        range.setStart(savedSelectionRef.current.node, savedSelectionRef.current.offset);
        range.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(range);
      } catch {
        // If restoration fails, append at end
        range = document.createRange();
        range.selectNodeContents(editorRef.current);
        range.collapse(false);
      }
    } else if (sel && sel.rangeCount > 0) {
      range = sel.getRangeAt(0);
      if (!editorRef.current.contains(range.startContainer)) {
        // Selection is outside editor, append at end
        range = document.createRange();
        range.selectNodeContents(editorRef.current);
        range.collapse(false);
      }
    } else {
      // No selection, append at end
      range = document.createRange();
      range.selectNodeContents(editorRef.current);
      range.collapse(false);
    }

    // Insert the field span
    const temp = document.createElement('div');
    temp.innerHTML = fieldHtml;
    const fieldNode = temp.firstChild as Node;
    
    range.deleteContents();
    range.insertNode(fieldNode);
    
    // Move cursor after the inserted field
    range.setStartAfter(fieldNode);
    range.collapse(true);
    sel?.removeAllRanges();
    sel?.addRange(range);

    handleInput();
    setShowFieldPicker(false);
    savedSelectionRef.current = null;
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Prevent Enter from creating new lines
    if (e.key === 'Enter') {
      e.preventDefault();
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    document.execCommand('insertText', false, text);
  };

  const isEmpty = value.length === 0 || (value.length === 1 && value[0]!.type === 'text' && value[0]!.value === '');

  return (
    <div className="relative">
      <div className="flex items-start gap-1 min-h-[38px] px-2 py-1.5 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-md focus-within:ring-2 focus-within:ring-brand-primary">
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          onInput={handleInput}
          onClick={handleClick}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onBlur={saveSelection}
          data-placeholder={placeholder}
          className={`flex-1 min-h-[24px] outline-none text-body-sm text-text-primary dark:text-text-primary-dark font-inter leading-relaxed ${
            isEmpty ? 'empty:before:content-[attr(data-placeholder)] empty:before:text-text-caption dark:before:text-text-caption-dark dark:empty:before:text-text-caption-dark' : ''
          }`}
          style={{ wordBreak: 'break-word' }}
        />
        
        <button
          type="button"
          data-field-picker-trigger
          onClick={handleOpenPicker}
          className="flex-shrink-0 p-1 rounded hover:bg-container-grey dark:hover:bg-container-grey-dark text-text-caption dark:text-text-caption-dark hover:text-brand-primary dark:hover:text-brand-primary-dark transition-colors"
          title="Insert field value"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      {showFieldPicker && (
        <div
          ref={pickerRef}
          className="absolute z-50 bg-ui-background dark:bg-ui-background-dark border border-border dark:border-border-dark rounded-lg shadow-lg"
          style={{
            width: FIELD_PICKER_WIDTH_PX,
            ...(pickerPosition
              ? { top: pickerPosition.top, left: pickerPosition.left }
              : { top: '100%', left: 0, marginTop: 4 }),
          }}
        >
          <div className="p-2 border-b border-border dark:border-border-dark">
            <input
              type="text"
              placeholder="Search fields..."
              value={fieldSearch}
              onChange={(e) => setFieldSearch(e.target.value)}
              className="w-full px-2 py-1.5 text-body-sm bg-container-grey dark:bg-container-grey-dark border-none rounded focus:outline-none focus:ring-1 focus:ring-brand-primary text-text-primary dark:text-text-primary-dark font-inter"
              autoFocus
            />
          </div>
          <div className="max-h-48 overflow-y-auto p-1">
            {filteredFields.length === 0 ? (
              <p className="px-2 py-3 text-body-sm text-text-caption dark:text-text-caption-dark text-center font-inter">
                No fields found
              </p>
            ) : (
              filteredFields.map((field) => {
                const src = fieldSources?.[field];
                const color = src ? getImportColor(src.colorIndex) : null;
                return (
                  <button
                    key={field}
                    type="button"
                    onClick={() => insertFieldAtCursor(field)}
                    className="w-full text-left px-2 py-1.5 text-body-sm text-text-primary dark:text-text-primary-dark hover:bg-container-grey dark:hover:bg-container-grey-dark rounded font-inter flex items-center gap-2"
                  >
                    {color && <span className={`w-2 h-2 rounded-full flex-shrink-0 ${color.dot}`} />}
                    {/* The field name is the identifier being chosen, so it
                        grows and truncates last; the source caption yields
                        first. Both carry a title so the full text is always
                        recoverable on hover. */}
                    <span className="flex-1 min-w-0 truncate" title={formatFieldName(field)}>
                      {formatFieldName(field)}
                    </span>
                    {src && (
                      <span
                        className="shrink min-w-0 max-w-[45%] text-body-xs text-text-caption dark:text-text-caption-dark truncate"
                        title={src.importName}
                      >
                        · {src.importName}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default TokenInput;