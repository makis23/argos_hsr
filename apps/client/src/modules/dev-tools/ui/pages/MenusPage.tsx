// apps/client/src/modules/dev-tools/ui/pages/MenusPage.tsx
import React, { useState } from 'react';
import { Archive, Copy, Download, MoreVertical, Pencil, SlidersHorizontal, Trash2 } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  FormField,
  IconButton,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import ComparisonTable from '../ComparisonTable';
import InlineCode from '../InlineCode';

const COLUMNS = ['Impressions', 'Clicks', 'Cost', 'Revenue'] as const;

const PREVIEW_CODE = `<DropdownMenu>
  <DropdownMenuTrigger asChild>
    <IconButton label="Actions for Campaign A" icon={<MoreVertical className="w-4 h-4" />} />
  </DropdownMenuTrigger>
  <DropdownMenuContent align="end">
    <DropdownMenuItem onSelect={edit}><Pencil className="w-4 h-4" /> Edit</DropdownMenuItem>
    <DropdownMenuItem onSelect={duplicate}><Copy className="w-4 h-4" /> Duplicate</DropdownMenuItem>
    <DropdownMenuSeparator />
    <DropdownMenuItem destructive onSelect={remove}><Trash2 className="w-4 h-4" /> Delete</DropdownMenuItem>
  </DropdownMenuContent>
</DropdownMenu>`;

const LABEL_CODE = `// a label names a group; a separator splits groups
<DropdownMenuContent>
  <DropdownMenuLabel>Campaign A</DropdownMenuLabel>
  <DropdownMenuGroup>
    <DropdownMenuItem>Edit<DropdownMenuShortcut>⌘E</DropdownMenuShortcut></DropdownMenuItem>
    <DropdownMenuItem>Export<DropdownMenuShortcut>⌘S</DropdownMenuShortcut></DropdownMenuItem>
  </DropdownMenuGroup>
  <DropdownMenuSeparator />
  <DropdownMenuLabel>Advanced actions</DropdownMenuLabel>
  <DropdownMenuItem><Archive className="w-4 h-4" /> Archive</DropdownMenuItem>
</DropdownMenuContent>`;

const CHECKBOX_CODE = `// the menu stays a list of actions; each one flips a setting
<DropdownMenuContent align="end">
  <DropdownMenuLabel inset>Columns</DropdownMenuLabel>
  {COLUMNS.map((c) => (
    <DropdownMenuCheckboxItem key={c} checked={visible.includes(c)}
      onCheckedChange={() => toggle(c)}
      // keep the menu open so several columns can be flipped in one go
      onSelect={(e) => e.preventDefault()}>
      {c}
    </DropdownMenuCheckboxItem>
  ))}
</DropdownMenuContent>`;

const RADIO_CODE = `<DropdownMenuContent>
  <DropdownMenuLabel inset>Sort by</DropdownMenuLabel>
  <DropdownMenuRadioGroup value={sort} onValueChange={setSort}>
    <DropdownMenuRadioItem value="cost">Cost</DropdownMenuRadioItem>
    <DropdownMenuRadioItem value="revenue">Revenue</DropdownMenuRadioItem>
  </DropdownMenuRadioGroup>
  <DropdownMenuSeparator />
  {/* inset lines a plain row up with the checked rows above */}
  <DropdownMenuItem inset>Reset sort</DropdownMenuItem>
</DropdownMenuContent>`;

const SUB_CODE = `<DropdownMenuSub>
  <DropdownMenuSubTrigger><Download className="w-4 h-4 text-icon-control" /> Export</DropdownMenuSubTrigger>
  <DropdownMenuSubContent>
    <DropdownMenuItem>CSV</DropdownMenuItem>
    <DropdownMenuItem>Google Sheets</DropdownMenuItem>
  </DropdownMenuSubContent>
</DropdownMenuSub>`;

const POPOVER_CODE = `// free content: a heading, a field, a button
<Popover>
  <PopoverTrigger asChild>
    <Button variant="secondary">Set target</Button>
  </PopoverTrigger>
  <PopoverContent className="w-[260px] p-md-2">
    <FormField label="Target COS" hint="Applies to every campaign in this label.">
      {(field) => <Input id={field.id} aria-describedby={field.describedBy} />}
    </FormField>
    <Button size="sm" className="mt-md-2">Apply</Button>
  </PopoverContent>
</Popover>`;

const RowActions: React.FC = () => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <IconButton label="Actions for Campaign A" icon={<MoreVertical className="h-4 w-4" />} />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuItem>
        <Pencil className="h-4 w-4" /> Edit
      </DropdownMenuItem>
      <DropdownMenuItem>
        <Copy className="h-4 w-4" /> Duplicate
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem destructive>
        <Trash2 className="h-4 w-4" /> Delete
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
);

const MenusPage: React.FC = () => {
  const [visible, setVisible] = useState<string[]>(['Impressions', 'Clicks', 'Cost']);
  const [sort, setSort] = useState('cost');

  return (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="DropdownMenu and Popover"
        description="DropdownMenu lists actions behind a button; Popover holds a small piece of free content anchored to one."
      />

      <ShowcaseSection
        title="Live preview"
        tone="plain"
        guidance="Menus and popovers open in a portal, so they follow the app theme, not the panel the trigger sits in."
      >
        <div className="space-y-sm">
          <PreviewSurface>
            <RowActions />
          </PreviewSurface>
          <CodeBlock code={PREVIEW_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <VariantExample name="Icons, separator and a destructive item" code={PREVIEW_CODE}>
            <RowActions />
          </VariantExample>

          <VariantExample name="Labels, groups and shortcuts" code={LABEL_CODE}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary">Campaign actions</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuLabel>Campaign A</DropdownMenuLabel>
                <DropdownMenuGroup>
                  <DropdownMenuItem>
                    Edit<DropdownMenuShortcut>⌘E</DropdownMenuShortcut>
                  </DropdownMenuItem>
                  <DropdownMenuItem>
                    Export<DropdownMenuShortcut>⌘S</DropdownMenuShortcut>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Advanced actions</DropdownMenuLabel>
                <DropdownMenuItem>
                  <Archive className="h-4 w-4" /> Archive
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </VariantExample>

          <VariantExample name="Checkbox items" code={CHECKBOX_CODE}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary" leftIcon={<SlidersHorizontal className="h-4 w-4" />}>
                  Columns
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel inset>Columns</DropdownMenuLabel>
                {COLUMNS.map((c) => (
                  <DropdownMenuCheckboxItem
                    key={c}
                    checked={visible.includes(c)}
                    onCheckedChange={() =>
                      setVisible((v) => (v.includes(c) ? v.filter((x) => x !== c) : [...v, c]))
                    }
                    // keep the menu open so several columns can be flipped in one go
                    onSelect={(e) => e.preventDefault()}
                  >
                    {c}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </VariantExample>

          <VariantExample name="Radio items and inset" code={RADIO_CODE}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary">Sort: {sort === 'cost' ? 'Cost' : 'Revenue'}</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuLabel inset>Sort by</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={sort} onValueChange={setSort}>
                  <DropdownMenuRadioItem value="cost">Cost</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="revenue">Revenue</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem inset onSelect={() => setSort('cost')}>
                  Reset sort
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </VariantExample>

          <VariantExample name="Submenu" code={SUB_CODE}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary">More</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem>
                  <Pencil className="h-4 w-4" /> Rename
                </DropdownMenuItem>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Download className="h-4 w-4 text-icon-control" /> Export
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <DropdownMenuItem>CSV</DropdownMenuItem>
                    <DropdownMenuItem>Google Sheets</DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </DropdownMenuContent>
            </DropdownMenu>
          </VariantExample>

          <VariantExample name="Popover" code={POPOVER_CODE}>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="secondary">Set target</Button>
              </PopoverTrigger>
              <PopoverContent className="w-[260px] p-md-2">
                <FormField label="Target COS" hint="Applies to every campaign in this label.">
                  {(field) => <Input id={field.id} aria-describedby={field.describedBy} placeholder="18%" />}
                </FormField>
                <Button size="sm" className="mt-md-2">
                  Apply
                </Button>
              </PopoverContent>
            </Popover>
          </VariantExample>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Code snippet">
        <CodeBlock code={PREVIEW_CODE} />
      </ShowcaseSection>

      <ShowcaseSection title="When to use it" tone="muted">
        <div className="space-y-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <p>
            <span className="font-medium text-text-primary">A menu is a list of things to do.</span>{' '}
            Each item runs something: edit, duplicate, export. If picking an item fills in a value, you want{' '}
            <InlineCode>Dropdown</InlineCode>, not a menu.
          </p>
          <p>
            <span className="font-medium text-text-primary">Delete goes last, after a separator.</span>{' '}
            Mark it <InlineCode>destructive</InlineCode> so it&apos;s red, and confirm it with a{' '}
            <InlineCode>ConfirmDialog</InlineCode> if it can&apos;t be undone.
          </p>
          <p>
            <span className="font-medium text-text-primary">Icons on all items or on none.</span>{' '}
            A menu where half the rows have icons looks misaligned. Use <InlineCode>inset</InlineCode> to line a
            plain row up with checkbox or radio rows.
          </p>
          <p>
            <span className="font-medium text-text-primary">Popover for anything that isn&apos;t a list.</span>{' '}
            A small form, a filter, a short explanation with a link. If it grows a footer with Save and
            Cancel, it&apos;s a <InlineCode>Modal</InlineCode>.
          </p>
          <ComparisonTable
            leftHeader="DropdownMenu"
            rightHeader="Dropdown"
            rows={[
              { left: 'Runs an action', right: 'Chooses a value' },
              { left: 'Trigger is a button: "…", "Actions", "Export"', right: 'Trigger is a field showing the current value' },
              { left: 'Closes and does something', right: 'Closes and the field shows the new value' },
              { left: 'Checkbox and radio items flip view settings', right: 'Lives in a form or filter bar' },
            ]}
          />
          <ComparisonTable
            leftHeader="DropdownMenu"
            rightHeader="Popover"
            rows={[
              { left: 'Rows of items, arrow keys move between them', right: 'Free content: fields, text, buttons, Tab moves between them' },
              { left: 'Closes when an item is picked', right: 'Stays open until dismissed' },
            ]}
          />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <li>
            The menu opens with Enter, Space or the down arrow. Arrow keys move between items, typing a letter
            jumps to a match, Escape closes it and focus goes back to the trigger.
          </li>
          <li>
            An icon-only trigger needs a name. <InlineCode>IconButton</InlineCode> takes a{' '}
            <InlineCode>label</InlineCode>; make it say which row: &quot;Actions for Campaign A&quot;, not just
            &quot;Actions&quot;.
          </li>
          <li>
            Checkbox and radio items announce their state. Their tick is drawn by the menu, so don&apos;t add a
            second one.
          </li>
          <li>
            Popover moves focus inside when it opens and back to the trigger on Escape. Content that&apos;s only
            needed on hover belongs in a tooltip instead.
          </li>
        </ul>
      </ShowcaseSection>
    </div>
  );
};

export default MenusPage;
