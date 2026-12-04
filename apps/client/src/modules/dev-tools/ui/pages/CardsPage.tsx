// apps/client/src/modules/dev-tools/ui/pages/CardsPage.tsx
import React, { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogBody,
  DialogTitle,
  DialogFooter,
  DialogTrigger,
  DialogClose,
  Button,
  Dropdown,
  FormField,
  Badge,
} from '@/components/ui';
import {
  Card,
  CardHeader,
  CardHeaderContent,
  CardClose,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from '@/components/ui/card';
import type { CardSize } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui';
import { Input } from '@/components/ui/input';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';
import ExampleTabs from '../ExampleTabs';

const STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'onboarding', label: 'Onboarding' },
];

const SIZE_TABS: { value: CardSize; label: string }[] = [
  { value: 'sm', label: 'sm' },
  { value: 'md', label: 'md' },
  { value: 'lg', label: 'lg' },
];

const HISTORY = [
  { at: '14:22', who: 'Dayo A.', what: 'Raised the COS target to 18%' },
  { at: '11:05', who: 'System', what: 'Feed re-crawled — 128 products' },
  { at: '09:47', who: 'Tunde B.', what: 'Paused the Shopping campaign' },
  { at: 'Yesterday', who: 'Dayo A.', what: 'Added 3 negative keywords' },
  { at: 'Yesterday', who: 'System', what: 'Budget rule fired — spend capped' },
  { at: '2 days ago', who: 'Tunde B.', what: 'Connected Merchant Center' },
  { at: '2 days ago', who: 'System', what: 'Nightly sync completed' },
];

const CONFIRM_CODE = `<Card size="sm">
  <CardHeader>
    <CardHeaderContent>
      <CardTitle>Discard changes?</CardTitle>
    </CardHeaderContent>
    <CardClose />
  </CardHeader>
  <CardContent>
    You've made changes to this client that haven't been saved yet.
  </CardContent>
  <CardFooter>
    <Button variant="destructive">Discard</Button>
    <Button variant="soft">Keep editing</Button>
  </CardFooter>
</Card>`;

const FORM_CODE = `<Card size="md">
  <CardHeader>
    <CardHeaderContent>
      <CardTitle>Add client</CardTitle>
      <CardDescription>They'll be added to your portfolio straight away.</CardDescription>
    </CardHeaderContent>
    <CardClose />
  </CardHeader>
  <CardContent>
    <FormField label="Client name" required>
      {(field) => <Input id={field.id} invalid={field.invalid} required={field.required} />}
    </FormField>
  </CardContent>
  <CardFooter>
    <Button variant="soft">Cancel</Button>
    <Button>Save client</Button>
  </CardFooter>
</Card>`;

const SIZE_CODE = `// sm 400 · md 512 · lg 768. Omit size and the card fills its parent.
// The widths come from what this app's own modals already needed;
// a confirmation wants sm, a form md, a table lg.
<Card size="md">
  …
</Card>`;

const SCROLL_CODE = `// Caps the height and scrolls the body. The header and footer are
// shrink-0, so the title and the actions stay put while the list moves.
// A scrollable card also gets a divider above the footer, and its
// scrollbar is inset off the card edge rather than hugging the border.
<Card size="md" scrollable>
  <CardHeader>…</CardHeader>
  <CardContent>{entries.map(…)}</CardContent>
  <CardFooter>…</CardFooter>
</Card>`;

const BARE_CODE = `// Header and footer are optional — the body's padding is unchanged,
// so a content-only card still lines up with a full one.
<Card size="md">
  <CardContent>
    …
  </CardContent>
</Card>`;

const SPLIT_CODE = `// When the destructive action isn't the opposite of the primary one,
// pull it to the far left so it can't be hit by muscle memory.
<CardFooter className="justify-between">
  <Button variant="destructive">Delete client</Button>
  <div className="flex items-center gap-sm">
    <Button variant="soft">Cancel</Button>
    <Button>Save changes</Button>
  </div>
</CardFooter>`;

const BUSY_CODE = `// busy makes the body non-interactive so fields can't be edited
// mid-submit. The spinner rides on the action button, not the card.
// On a Dialog it also blocks Escape, the overlay and the close button.
<Card size="md" busy={saving}>
  …
  <CardFooter>
    <Button variant="soft" disabled={saving}>Cancel</Button>
    <Button isLoading={saving} onClick={save}>Save client</Button>
  </CardFooter>
</Card>`;

const CONFIRM_DIALOG_CODE = `<ConfirmDialog
  open={open}
  onOpenChange={setOpen}
  destructive
  title="Delete MonkeySports?"
  description="This removes the client and its 14 alerts. It can't be undone."
  confirmLabel="Delete client"
  busy={deleting}
  onConfirm={handleDelete}
/>`;

const MODAL_CODE = `// The same card in an overlay. Dialog adds the focus trap, Escape,
// and the close button — the chrome and spacing are identical.
<Dialog>
  <DialogTrigger asChild>
    <Button variant="soft">Discard changes?</Button>
  </DialogTrigger>
  <DialogContent size="sm">
    <DialogHeader>
      <DialogTitle>Discard changes?</DialogTitle>
    </DialogHeader>
    <DialogBody>
      You've made changes to this client that haven't been saved yet.
    </DialogBody>
    <DialogFooter>
      <DialogClose asChild>
        <Button variant="destructive">Discard</Button>
      </DialogClose>
      <DialogClose asChild>
        <Button variant="soft">Keep editing</Button>
      </DialogClose>
    </DialogFooter>
  </DialogContent>
</Dialog>`;

/** The one destructive treatment used everywhere on this page. */
const DestructiveButton: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <Button variant="destructive">{children}</Button>
);

const ConfirmCard: React.FC = () => (
  <Card size="sm">
    <CardHeader>
      <CardHeaderContent>
        <CardTitle>Discard changes?</CardTitle>
      </CardHeaderContent>
      <CardClose />
    </CardHeader>
    <CardContent>
      You&apos;ve made changes to this client that haven&apos;t been saved yet.
    </CardContent>
    <CardFooter>
      <DestructiveButton>Discard</DestructiveButton>
      <Button variant="soft">Keep editing</Button>
    </CardFooter>
  </Card>
);

/** Runs the real dialog, including the locked busy state while it "deletes". */
const ConfirmDemo: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <>
      <Button variant="destructive" onClick={() => setOpen(true)}>
        Delete client
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        destructive
        title="Delete MonkeySports?"
        description="This removes the client and its 14 alerts. It can't be undone."
        confirmLabel="Delete client"
        busy={busy}
        onConfirm={() => {
          setBusy(true);
          setTimeout(() => {
            setBusy(false);
            setOpen(false);
          }, 1400);
        }}
      />
    </>
  );
};

const CardsPage: React.FC = () => {
  const [name, setName] = useState('MonkeySports');
  const [status, setStatus] = useState('active');
  const [saving, setSaving] = useState(false);
  const [size, setSize] = useState<CardSize>('md');

  const clientForm = (
    <>
      <FormField label="Client name" required>
        {(field) => (
          <Input
            id={field.id}
            invalid={field.invalid}
            required={field.required}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </FormField>
      <FormField label="Status">
        {(field) => (
          <Dropdown
            aria-label="Status"
            options={STATUS_OPTIONS}
            value={status}
            onChange={setStatus}
            invalid={field.invalid}
          />
        )}
      </FormField>
    </>
  );

  return (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="Card"
        description="A bordered container with a grey header, a divider, a body and right-aligned actions — a modal is this card in an overlay."
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <PreviewSurface>
            <ConfirmCard />
          </PreviewSurface>
          <CodeBlock code={CONFIRM_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <VariantExample name="Confirmation" code={CONFIRM_CODE}>
            <ConfirmCard />
          </VariantExample>

          <VariantExample name="Form" code={FORM_CODE}>
            <Card size="md">
              <CardHeader>
                <CardHeaderContent>
                  <CardTitle>Add client</CardTitle>
                  <CardDescription>
                    They&apos;ll be added to your portfolio straight away.
                  </CardDescription>
                </CardHeaderContent>
                <CardClose />
              </CardHeader>
              <CardContent>{clientForm}</CardContent>
              <CardFooter>
                <Button variant="soft">Cancel</Button>
                <Button>Save client</Button>
              </CardFooter>
            </Card>
          </VariantExample>

          <div className="space-y-sm">
            <div className="flex items-center justify-between gap-md-2">
              <h3 className="text-body-sm font-medium text-text-primary">
                Size
              </h3>
              <ExampleTabs
                aria-label="Card size"
                options={SIZE_TABS}
                value={size}
                onChange={setSize}
              />
            </div>
            <PreviewSurface fill>
              <Card size={size}>
                <CardHeader>
                  <CardHeaderContent>
                    <CardTitle>Add client</CardTitle>
                    <CardDescription>
                      They&apos;ll be added to your portfolio straight away.
                    </CardDescription>
                  </CardHeaderContent>
                  <CardClose />
                </CardHeader>
                <CardContent>{clientForm}</CardContent>
                <CardFooter>
                  <Button variant="soft">Cancel</Button>
                  <Button>Save client</Button>
                </CardFooter>
              </Card>
            </PreviewSurface>
            <CodeBlock code={SIZE_CODE} />
          </div>

          <VariantExample name="Scrollable" code={SCROLL_CODE}>
            <Card size="md" scrollable className="max-h-[280px]">
              <CardHeader>
                <CardHeaderContent>
                  <CardTitle>Change history</CardTitle>
                  <CardDescription>MonkeySports</CardDescription>
                </CardHeaderContent>
                <CardClose />
              </CardHeader>
              <CardContent className="gap-0 pt-0">
                {HISTORY.map((entry, i) => (
                  <div
                    key={i}
                    className="flex items-baseline gap-md-2 py-md-2 border-b border-divider last:border-0"
                  >
                    <span className="w-20 shrink-0 text-body-xs text-text-caption">
                      {entry.at}
                    </span>
                    <span className="min-w-0">
                      <span className="text-text-primary">
                        {entry.who}
                      </span>{' '}
                      {entry.what}
                    </span>
                  </div>
                ))}
              </CardContent>
              <CardFooter>
                <Button variant="soft">Close</Button>
              </CardFooter>
            </Card>
          </VariantExample>

          <VariantExample name="Content only" code={BARE_CODE}>
            <Card size="md">
              <CardContent className="pt-lg-2">
                <div className="flex items-center justify-between gap-md-2">
                  <span className="text-text-primary">
                    Feed quality
                  </span>
                  <Badge variant="error" appearance="soft" icon={null}>
                    3 errors
                  </Badge>
                </div>
                <div className="flex items-center justify-between gap-md-2">
                  <span className="text-text-primary">
                    Products crawled
                  </span>
                  <span>128</span>
                </div>
                <div className="flex items-center justify-between gap-md-2">
                  <span className="text-text-primary">Last run</span>
                  <span>2 hours ago</span>
                </div>
              </CardContent>
            </Card>
          </VariantExample>

          <VariantExample name="Split footer" code={SPLIT_CODE}>
            <Card size="md">
              <CardHeader>
                <CardHeaderContent>
                  <CardTitle>Edit client</CardTitle>
                  <CardDescription>MonkeySports</CardDescription>
                </CardHeaderContent>
                <CardClose />
              </CardHeader>
              <CardContent>{clientForm}</CardContent>
              <CardFooter className="justify-between">
                <DestructiveButton>Delete client</DestructiveButton>
                <div className="flex items-center gap-sm">
                  <Button variant="soft">Cancel</Button>
                  <Button>Save changes</Button>
                </div>
              </CardFooter>
            </Card>
          </VariantExample>

          <VariantExample name="Submitting" code={BUSY_CODE}>
            <Card size="md" busy={saving}>
              <CardHeader>
                <CardHeaderContent>
                  <CardTitle>Add client</CardTitle>
                  <CardDescription>
                    They&apos;ll be added to your portfolio straight away.
                  </CardDescription>
                </CardHeaderContent>
                <CardClose disabled={saving} />
              </CardHeader>
              <CardContent>{clientForm}</CardContent>
              <CardFooter>
                <Button variant="soft" disabled={saving}>
                  Cancel
                </Button>
                <Button
                  isLoading={saving}
                  onClick={() => {
                    setSaving(true);
                    window.setTimeout(() => setSaving(false), 2000);
                  }}
                >
                  Save client
                </Button>
              </CardFooter>
            </Card>
          </VariantExample>

          <VariantExample name="Confirm before something irreversible" code={CONFIRM_DIALOG_CODE}>
            <ConfirmDemo />
          </VariantExample>

          <VariantExample name="As a modal" code={MODAL_CODE}>
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="soft">Discard changes?</Button>
              </DialogTrigger>
              <DialogContent size="sm">
                <DialogHeader>
                  <DialogTitle>Discard changes?</DialogTitle>
                </DialogHeader>
                <DialogBody>
                  You&apos;ve made changes to this client that haven&apos;t been saved yet.
                </DialogBody>
                <DialogFooter>
                  <DialogClose asChild>
                    <Button variant="destructive">Discard</Button>
                  </DialogClose>
                  <DialogClose asChild>
                    <Button variant="soft">Keep editing</Button>
                  </DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </VariantExample>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Code snippet">
        <CodeBlock code={MODAL_CODE} />
      </ShowcaseSection>

      <ShowcaseSection title="When to use it" tone="muted">
        <div className="space-y-md-2 text-body-sm text-text-subtitle leading-relaxed">
          <p>
            <span className="font-medium text-text-primary">
              A modal is a card, not a separate component.
            </span>{' '}
            <InlineCode>Dialog</InlineCode> carries identical chrome, spacing and{' '}
            <InlineCode>size</InlineCode>/<InlineCode>scrollable</InlineCode>/
            <InlineCode>busy</InlineCode> props. Use the card inline when the content belongs on
            the page; reach for the modal only when the interaction must block everything else.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              One action pairing, everywhere.
            </span>{' '}
            The primary action is a plain <InlineCode>&lt;Button&gt;</InlineCode> and its companion
            is always <InlineCode>variant=&quot;soft&quot;</InlineCode> — never a mix of secondary and soft
            across screens. A destructive action is <InlineCode>variant=&quot;destructive&quot;</InlineCode>,
            a borderless button in error colour, so the safe choice stays the visually obvious one.
          </p>
          <p>
            <span className="font-medium text-text-primary">Size.</span>{' '}
            <InlineCode>sm</InlineCode> for a confirmation, <InlineCode>md</InlineCode> for a form,{' '}
            <InlineCode>lg</InlineCode> for tables and side-by-side content. Leave{' '}
            <InlineCode>size</InlineCode> off and the card fills its parent. Add <InlineCode>scrollable</InlineCode> for long bodies rather than letting
            the card run past the viewport.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Spacing is fixed, not per-screen.
            </span>{' '}
            Each section owns its own padding — 16px sides throughout, 12px above the body and
            footer — and the card owns the single bottom inset. Don&apos;t add margins to line things
            up; if something looks off, it&apos;s a bug in the component.
          </p>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc pl-md-2 space-y-md text-body-sm text-text-subtitle leading-relaxed">
          <li>
            The card is a plain <InlineCode>&lt;div&gt;</InlineCode> — no roles, no focus
            behaviour. <InlineCode>CardTitle</InlineCode> renders an{' '}
            <InlineCode>&lt;h3&gt;</InlineCode>, so the title is part of the page&apos;s heading
            outline; check that level fits where the card sits.
          </li>
          <li>
            <InlineCode>CardClose</InlineCode> ships with{' '}
            <InlineCode>aria-label=&quot;Close&quot;</InlineCode> and a focus ring, so an icon-only button
            never ends up without an accessible name.
          </li>
          <li>
            As a modal it gains <InlineCode>role=&quot;dialog&quot;</InlineCode>,{' '}
            <InlineCode>aria-modal=&quot;true&quot;</InlineCode>, a focus trap, Escape-to-close and focus
            return to the trigger. Always include a <InlineCode>DialogTitle</InlineCode>, even
            visually hidden, since it provides the accessible name.
          </li>
          <li>
            <InlineCode>busy</InlineCode> sets <InlineCode>aria-busy</InlineCode> and, on a modal,
            blocks Escape and the overlay — so a submit can&apos;t be abandoned halfway by reflex.
          </li>
        </ul>
      </ShowcaseSection>
    </div>
  );
};

export default CardsPage;
