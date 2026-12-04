// apps/client/src/modules/dev-tools/ui/CodeBlock.tsx
import React, { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { IconButton } from '@/components/ui';

interface CodeBlockProps {
  /** The real, accurate usage snippet for this component. */
  code: string;
}

// Comments, strings, JSX tags and a few keywords: enough structure to scan a snippet.
// Highlighting uses two existing token colors rather than a syntax palette.
const TOKEN_PATTERN =
  /(\/\/[^\n]*)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(<\/?[A-Za-z][\w.]*)|(\b(?:import|from|export|const|return|function|satisfies|default|new)\b)/g;

function highlight(code: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  TOKEN_PATTERN.lastIndex = 0;

  while ((match = TOKEN_PATTERN.exec(code)) !== null) {
    if (match.index > lastIndex) nodes.push(code.slice(lastIndex, match.index));
    const [full, comment, string, tag, keyword] = match;
    if (comment) {
      nodes.push(<span key={key++} className="italic text-text-caption">{comment}</span>);
    } else if (string) {
      nodes.push(<span key={key++} className="text-brand-success">{string}</span>);
    } else if (tag || keyword) {
      nodes.push(<span key={key++} className="text-brand-primary">{tag || keyword}</span>);
    }
    lastIndex = match.index + full.length;
  }
  if (lastIndex < code.length) nodes.push(code.slice(lastIndex));
  return nodes;
}

/** A highlighted usage snippet with a copy-to-clipboard action. */
const CodeBlock: React.FC<CodeBlockProps> = ({ code }) => {
  const [copied, setCopied] = useState(false);
  const highlighted = useMemo(() => highlight(code), [code]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // The clipboard can be blocked (permissions, insecure context): fail quietly.
    }
  };

  return (
    <div className="relative">
      {/* pr-12 keeps the corner the copy button sits in free of code. */}
      <pre className="overflow-x-auto rounded-lg bg-container-grey p-md-2 pr-12 font-mono text-body-xs leading-relaxed text-text-primary">
        <code>{highlighted}</code>
      </pre>
      <IconButton
        variant="secondary"
        size="sm"
        label={copied ? 'Copied' : 'Copy code'}
        icon={copied ? <Check className="h-3.5 w-3.5 text-brand-success" /> : <Copy className="h-3.5 w-3.5" />}
        onClick={handleCopy}
        className="absolute right-2 top-2"
      />
    </div>
  );
};

export default CodeBlock;
