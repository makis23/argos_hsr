// apps/client/src/modules/dev-tools/ui/pages/CommandPalettePage.tsx
import React, { useRef, useState } from 'react';
import {
  CommandPalette,
  CommandPaletteTrigger,
  Kbd,
  MOD_KEY_LABEL,
  rankCommandItems,
  type CommandItem,
} from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import ComparisonTable from '../ComparisonTable';
import InlineCode from '../InlineCode';

// Placeholder rows, so the preview has something to search.
const ITEMS: CommandItem[] = [
  { id: '/issue-center/dashboard', name: 'Dashboard', path: 'Issue Center' },
  { id: '/issue-center/all-issues', name: 'All Issues', path: 'Issue Center' },
  { id: '/issue-center/storefront-issues', name: 'Storefront Issues', path: 'Issue Center' },
  { id: '/sem/summary', name: 'SEM Summary', path: 'Tools › SEM' },
  { id: '/seo/audit', name: 'Site Audit', path: 'Tools › SEO' },
  { id: '/dev-tools/ui', name: 'UI', path: 'Tools › Dev Tools' },
];

const USAGE_CODE = `const { open, setOpen } = useCommandPalette();   // owns the ${MOD_KEY_LABEL} shortcut
const triggerRef = useRef<HTMLButtonElement>(null);

<CommandPaletteTrigger ref={triggerRef} onOpen={() => setOpen(true)} />
<CommandPalette
  open={open}
  onOpenChange={setOpen}
  anchorRef={triggerRef}          // the palette grows out of this element
  items={items}                   // everything searchable, in display order
  suggestions={suggestions}       // shown while the query is empty
  onSelect={(item) => navigate(item.id)}
/>`;

const RANK_CODE = `// cmdk's own filtering is off; ranking is explicit and stable:
//   0  the name starts with the query
//   1  the name contains it
//   2  only the path contains it
// Order inside a rank is the order you passed in, so results still
// read in sidebar order. Capped at 50.
rankCommandItems(items, 'iss')`;

const CommandPalettePage: React.FC = () => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="Command Palette"
        description={`A search overlay opened from a field or with ${MOD_KEY_LABEL}. It grows out of its own trigger rather than appearing over the page, so where it came from stays obvious.`}
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <PreviewSurface>
            <div className="w-[260px]">
              <CommandPaletteTrigger ref={triggerRef} onOpen={() => setOpen(true)} />
            </div>
            <CommandPalette
              open={open}
              onOpenChange={setOpen}
              anchorRef={triggerRef}
              items={ITEMS}
              suggestions={ITEMS.slice(0, 3)}
              onSelect={() => setOpen(false)}
            />
          </PreviewSurface>
          <CodeBlock code={USAGE_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Trigger" tone="plain">
        <div className="flex flex-wrap gap-xl">
          <VariantExample
            name="Expanded sidebar"
            code={'<CommandPaletteTrigger onOpen={open} />'}
          >
            <div className="w-[220px]">
              <CommandPaletteTrigger onOpen={() => setOpen(true)} />
            </div>
          </VariantExample>
          <VariantExample
            name="Collapsed sidebar"
            code={'<CommandPaletteTrigger collapsed onOpen={open} />'}
          >
            <CommandPaletteTrigger collapsed onOpen={() => setOpen(true)} />
          </VariantExample>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Key caps" tone="plain">
        <div className="flex items-center gap-md-2">
          <Kbd>{MOD_KEY_LABEL}</Kbd>
          <Kbd>Esc</Kbd>
          <Kbd>&uarr;</Kbd>
          <Kbd>&darr;</Kbd>
          <span className="text-body-sm text-text-subtitle">
            <InlineCode>Kbd</InlineCode> renders a real <InlineCode>&lt;kbd&gt;</InlineCode>, so a
            screen reader announces it as keyboard input.
          </span>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Ranking" tone="plain">
        <CodeBlock code={RANK_CODE} />
        <div className="mt-sm space-y-xxs">
          {rankCommandItems(ITEMS, 'iss').map((item) => (
            <div key={item.id} className="text-body-sm text-text-primary">
              {item.name}{' '}
              <span className="text-body-xs text-text-caption">{item.path}</span>
            </div>
          ))}
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="When to use" tone="plain">
        <ComparisonTable
          leftHeader="Use Command Palette when"
          rightHeader="Use something else when"
          rows={[
            {
              left: 'Jumping to any page in the app from anywhere, by name.',
              right: 'Combobox — picking one value for a field from a long list.',
            },
            {
              left: 'The target is a destination, not a value.',
              right: 'SearchInput — filtering the rows already on the screen.',
            },
          ]}
        />
      </ShowcaseSection>
    </div>
  );
};

export default CommandPalettePage;
