// apps/client/src/modules/dev-tools/ui/pages/ModalPage.tsx
import React, { useState } from 'react';
import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  FormField,
  Input,
  Modal,
} from '@/components/ui';
import type { DialogSize } from '@/components/ui';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import ComparisonTable from '../ComparisonTable';
import InlineCode from '../InlineCode';
import ExampleTabs from '../ExampleTabs';

const SIZE_TABS: { value: DialogSize; label: string }[] = [
  { value: 'sm', label: 'sm' },
  { value: 'md', label: 'md' },
  { value: 'lg', label: 'lg' },
];

// Placeholder entries for the scrolling dialog.
const HISTORY = Array.from({ length: 14 }, (_, i) => `Change ${i + 1} to Campaign A`);

const PREVIEW_CODE = `const [open, setOpen] = useState(false);

<Button onClick={() => setOpen(true)}>Edit client</Button>
<Modal
  open={open}
  onClose={() => setOpen(false)}
  title="Edit client"
  description="Changes apply to every connected account."
  footer={<>
    <Button variant="soft" onClick={() => setOpen(false)}>Cancel</Button>
    <Button onClick={save}>Save client</Button>
  </>}
>
  <FormField label="Client name" required>
    {(field) => <Input id={field.id} invalid={field.invalid} required={field.required} />}
  </FormField>
</Modal>`;

const SIZE_CODE = `// sm 400 · md 512 · lg 768. sm is the default.
<Modal size="md" … />`;

const BUSY_CODE = `// busy dims the body and blocks Escape, outside clicks and the close
// button while the save runs. The spinner rides on the action.
<Modal
  open={open}
  onClose={close}
  busy={saving}
  closeOnOutsideClick={false}
  title="Add client"
  footer={<>
    <Button variant="soft" onClick={close} disabled={saving}>Cancel</Button>
    <Button onClick={save} isLoading={saving}>Save client</Button>
  </>}
>
  …
</Modal>`;

const CONFIRM_CODE = `<ConfirmDialog
  open={open}
  onOpenChange={setOpen}
  title="Delete Campaign A?"
  message="This removes the campaign and its 3 alerts. It can't be undone."
  confirmLabel="Delete campaign"
  busy={deleting}
  onConfirm={handleDelete}
/>`;

const CONFIRM_SAFE_CODE = `// destructive={false}: a primary confirm for actions you can undo
<ConfirmDialog
  open={open}
  onOpenChange={setOpen}
  destructive={false}
  title="Publish changes?"
  message="The new targets go live on the next sync."
  confirmLabel="Publish"
  onConfirm={publish}
/>`;

const PARTS_CODE = `// the parts, for layouts Modal doesn't cover
<Dialog>
  <DialogTrigger asChild>
    <Button variant="secondary">Change history</Button>
  </DialogTrigger>
  <DialogContent size="md" scrollable>
    <DialogHeader>
      <DialogTitle>Change history</DialogTitle>
      <DialogDescription>Campaign A</DialogDescription>
    </DialogHeader>
    <DialogBody>{entries.map(…)}</DialogBody>
    <DialogFooter>
      <DialogClose asChild>
        <Button variant="soft">Close</Button>
      </DialogClose>
    </DialogFooter>
  </DialogContent>
</Dialog>`;

/** The live preview: a Modal with a one-field form. Each panel gets its own state. */
const EditClientDemo: React.FC<{ size?: DialogSize; label?: string }> = ({ size = 'sm', label = 'Edit client' }) => {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('Client A');
  const close = () => setOpen(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>{label}</Button>
      <Modal
        open={open}
        onClose={close}
        size={size}
        title="Edit client"
        description="Changes apply to every connected account."
        footer={
          <>
            <Button variant="soft" onClick={close}>
              Cancel
            </Button>
            <Button onClick={close}>Save client</Button>
          </>
        }
      >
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
      </Modal>
    </>
  );
};

const BusyDemo: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const close = () => setOpen(false);
  const save = () => {
    setSaving(true);
    window.setTimeout(() => {
      setSaving(false);
      setOpen(false);
    }, 1600);
  };
  return (
    <>
      <Button onClick={() => setOpen(true)}>Add client</Button>
      <Modal
        open={open}
        onClose={close}
        busy={saving}
        closeOnOutsideClick={false}
        title="Add client"
        footer={
          <>
            <Button variant="soft" onClick={close} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={save} isLoading={saving}>
              Save client
            </Button>
          </>
        }
      >
        <FormField label="Client name" required>
          {(field) => <Input id={field.id} invalid={field.invalid} required={field.required} placeholder="Client A" />}
        </FormField>
      </Modal>
    </>
  );
};

const ConfirmDemo: React.FC<{ destructive: boolean }> = ({ destructive }) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirm = () => {
    setBusy(true);
    window.setTimeout(() => {
      setBusy(false);
      setOpen(false);
    }, 1400);
  };
  return destructive ? (
    <>
      <Button variant="error" onClick={() => setOpen(true)}>
        Delete campaign
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Delete Campaign A?"
        message="This removes the campaign and its 3 alerts. It can't be undone."
        confirmLabel="Delete campaign"
        busy={busy}
        onConfirm={confirm}
      />
    </>
  ) : (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Publish changes
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        destructive={false}
        title="Publish changes?"
        message="The new targets go live on the next sync."
        confirmLabel="Publish"
        busy={busy}
        onConfirm={confirm}
      />
    </>
  );
};

const PartsDemo: React.FC = () => (
  <Dialog>
    <DialogTrigger asChild>
      <Button variant="secondary">Change history</Button>
    </DialogTrigger>
    <DialogContent size="md" scrollable>
      <DialogHeader>
        <DialogTitle>Change history</DialogTitle>
        <DialogDescription>Campaign A</DialogDescription>
      </DialogHeader>
      <DialogBody className="gap-0">
        {HISTORY.map((entry) => (
          <div key={entry} className="border-b border-divider py-sm last:border-0">
            {entry}
          </div>
        ))}
      </DialogBody>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="soft">Close</Button>
        </DialogClose>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);

const ModalPage: React.FC = () => {
  const [size, setSize] = useState<DialogSize>('md');

  return (
    <div className="w-full space-y-xl">
      <ComponentPageHeader
        name="Modal"
        description="A dialog that blocks the page for one task — Modal for forms, ConfirmDialog for “are you sure?”, the Dialog parts for anything else."
      />

      <ShowcaseSection
        title="Live preview"
        tone="plain"
        guidance="Dialogs open in a portal over the whole app, so they follow the app theme, not the panel the button sits in."
      >
        <div className="space-y-sm">
          <PreviewSurface>
            <EditClientDemo />
          </PreviewSurface>
          <CodeBlock code={PREVIEW_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <div className="space-y-sm">
            <div className="flex items-center justify-between gap-md-2">
              <h3 className="text-body-sm font-medium text-text-primary">Size</h3>
              <ExampleTabs aria-label="Modal size" options={SIZE_TABS} value={size} onChange={setSize} />
            </div>
            <PreviewSurface>
              <EditClientDemo key={size} size={size} label={`Open ${size} modal`} />
            </PreviewSurface>
            <CodeBlock code={SIZE_CODE} />
          </div>

          <VariantExample name="Submitting" code={BUSY_CODE}>
            <BusyDemo />
          </VariantExample>

          <VariantExample name="ConfirmDialog, destructive" code={CONFIRM_CODE}>
            <ConfirmDemo destructive />
          </VariantExample>

          <VariantExample name="ConfirmDialog, not destructive" code={CONFIRM_SAFE_CODE}>
            <ConfirmDemo destructive={false} />
          </VariantExample>

          <VariantExample name="Dialog parts, scrolling body" code={PARTS_CODE}>
            <PartsDemo />
          </VariantExample>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Code snippet">
        <CodeBlock code={PREVIEW_CODE} />
      </ShowcaseSection>

      <ShowcaseSection title="When to use it" tone="muted">
        <div className="space-y-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <p>
            <span className="font-medium text-text-primary">Only when the task has to block the page.</span>{' '}
            Editing one record, confirming a delete. If the content can sit on the page, put it in a{' '}
            <InlineCode>Section</InlineCode> or a <InlineCode>Card</InlineCode> instead.
          </p>
          <p>
            <span className="font-medium text-text-primary">Name the action.</span>{' '}
            &quot;Delete campaign&quot;, &quot;Save client&quot;, never &quot;OK&quot; or &quot;Yes&quot;. The title asks the question, the button
            answers it.
          </p>
          <p>
            <span className="font-medium text-text-primary">Cancel is soft, the action is primary.</span>{' '}
            Secondary action first, main action last, both on the right. A destructive confirm is red.
            ConfirmDialog does this for you.
          </p>
          <p>
            <span className="font-medium text-text-primary">Forms don&apos;t close on an outside click.</span>{' '}
            Pass <InlineCode>closeOnOutsideClick={'{false}'}</InlineCode> so a stray click doesn&apos;t throw away
            what was typed. Escape and Cancel still close it.
          </p>
          <p>
            <span className="font-medium text-text-primary">Size by content.</span>{' '}
            <InlineCode>sm</InlineCode> for a confirmation, <InlineCode>md</InlineCode> for a form,{' '}
            <InlineCode>lg</InlineCode> for a table. A long body takes <InlineCode>scrollable</InlineCode>{' '}
            on the Dialog parts rather than running past the screen.
          </p>
          <p>
            <span className="font-medium text-text-primary">Never hand-roll one.</span>{' '}
            A <InlineCode>fixed inset-0</InlineCode> div has no focus trap, no Escape and no way back to the
            button. Lint warns about it.
          </p>
          <ComparisonTable
            leftHeader="Modal / ConfirmDialog"
            rightHeader="Dialog parts"
            rows={[
              { left: 'Title, optional description, body, footer buttons', right: 'Anything else: no footer, a scrolling list, a custom header' },
              { left: 'You control open with state', right: 'DialogTrigger can open it without state' },
              { left: 'ConfirmDialog writes the buttons for you', right: 'You place DialogClose around each button' },
            ]}
          />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <li>
            Focus moves into the dialog when it opens, stays trapped inside, and returns to the button that
            opened it on close. Escape closes it.
          </li>
          <li>
            The title is the dialog&apos;s accessible name. With the parts, always include a{' '}
            <InlineCode>DialogTitle</InlineCode>, even a visually hidden one.
          </li>
          <li>
            The close button in the corner is named &quot;Close&quot;. <InlineCode>busy</InlineCode> sets{' '}
            <InlineCode>aria-busy</InlineCode> and disables it, so a save can&apos;t be abandoned halfway.
          </li>
          <li>
            The dialog follows the app theme. Check it with the app toggle, not the preview panels.
          </li>
        </ul>
      </ShowcaseSection>
    </div>
  );
};

export default ModalPage;
