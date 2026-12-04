// apps/client/src/modules/dev-tools/ui/pages/ToastPage.tsx
import React, { useState } from 'react';
import {
  Button,
  Toast,
  ToastProvider,
  ToastViewport,
  ToastTitle,
  ToastDescription,
  ToastClose,
  ToastAction,
  Toaster,
} from '@/components/ui';
import { toast } from '@/hooks/use-toast';
import ComponentPageHeader from '../ComponentPageHeader';
import ShowcaseSection from '../components/ShowcaseSection';
import PreviewSurface from '../PreviewSurface';
import VariantExample from '../VariantExample';
import CodeBlock from '../CodeBlock';
import InlineCode from '../InlineCode';

const PREVIEW_CODE = `import { toast } from '@/hooks/use-toast';

// shows only where a <Toaster /> is mounted
toast({
  variant: 'success',
  title: 'Client saved',
  description: 'MonkeySports is live across all four channels.',
});`;

const ACTION_CODE = `toast({
  title: 'Alert paused',
  description: 'CPC spike alerts are off for MonkeySports.',
  action: <ToastAction altText="Undo pausing the alert" onClick={restore}>Undo</ToastAction>,
});`;

const MOUNT_CODE = `// once, near the root — every toast() in the app renders through it
<Toaster />`;

const VARIANTS = [
  {
    variant: 'success' as const,
    title: 'Client saved',
    description: 'MonkeySports is live across all four channels.',
  },
  {
    variant: 'error' as const,
    title: "Couldn't save client",
    description: 'The Google Ads connection timed out. Nothing was changed.',
  },
  {
    variant: 'warning' as const,
    title: 'Saved with 3 warnings',
    description: 'Three products were rejected by Merchant Center.',
  },
  {
    variant: 'default' as const,
    title: 'Export queued',
    description: "We'll email you when it's ready.",
  },
];

/**
 * The showcase renders toasts statically inside their own ToastProvider rather
 * than firing real ones — a real toast leaves after five seconds, which makes
 * for documentation you have to keep re-triggering to read.
 */
const StaticToasts: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <ToastProvider duration={Infinity}>
    {children}
    {/*
      Radix portals every Toast.Root into the Viewport, wherever the JSX for it
      happens to sit — so the Viewport *is* the preview surface here, not a
      hidden sink beside one. It's overridden out of its fixed screen-corner
      position into a static block in the page flow: static beats fixed,
      max-w-none drops the 400px cap, and flex-col undoes flex-col-reverse so
      the toasts read in source order. cn() knows the spacing scale, so a plain
      p-0 replaces the viewport's p-lg-2.
    */}
    <ToastViewport className="static w-full max-w-none flex-col gap-sm p-0 sm:max-w-none" />
  </ToastProvider>
);

const ToastPage: React.FC = () => {
  const [undone, setUndone] = useState(false);

  return (
    <div className="w-full space-y-xl">
      {/* The app shell doesn't mount a Toaster, so this page mounts its own for the
          live-fire demo. Removing this does not affect the static previews. */}
      <Toaster />
      <ComponentPageHeader
        name="Toast"
        description="A short, self-dismissing confirmation of something that just happened — raised over the page rather than placed in it."
      />

      <ShowcaseSection title="Live preview" tone="plain">
        <div className="space-y-sm">
          <PreviewSurface>
            <div className="w-full max-w-[400px]">
              <StaticToasts>
                <Toast variant="success" open>
                  <ToastTitle>Client saved</ToastTitle>
                  <ToastDescription>MonkeySports is live across all four channels.</ToastDescription>
                  <ToastClose />
                </Toast>
              </StaticToasts>
            </div>
          </PreviewSurface>
          <CodeBlock code={PREVIEW_CODE} />
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Variants" tone="plain">
        <div className="space-y-xxxl">
          <VariantExample
            name="The four meanings"
            code={`toast({ variant: 'success' | 'error' | 'warning' | 'default', title, description })`}
            fill
          >
            <div className="w-full max-w-[400px]">
              <StaticToasts>
                {VARIANTS.map((v) => (
                  <Toast key={v.title} variant={v.variant} open>
                    <ToastTitle>{v.title}</ToastTitle>
                    <ToastDescription>{v.description}</ToastDescription>
                    <ToastClose />
                  </Toast>
                ))}
              </StaticToasts>
            </div>
          </VariantExample>

          <VariantExample name="With one action" code={ACTION_CODE} fill>
            <div className="w-full max-w-[400px]">
              <StaticToasts>
                <Toast open>
                  <ToastTitle>{undone ? 'Alert restored' : 'Alert paused'}</ToastTitle>
                  <ToastDescription>
                    {undone ? 'CPC spike alerts are running again.' : 'CPC spike alerts are off for MonkeySports.'}
                  </ToastDescription>
                  {!undone && (
                    <ToastAction altText="Undo pausing the alert" onClick={() => setUndone(true)}>
                      Undo
                    </ToastAction>
                  )}
                  <ToastClose />
                </Toast>
              </StaticToasts>
            </div>
          </VariantExample>

          <VariantExample name="Title only" code={`toast({ variant: 'success', title: 'Budget updated' });`} fill>
            <div className="w-full max-w-[400px]">
              <StaticToasts>
                <Toast variant="success" open>
                  <ToastTitle>Budget updated</ToastTitle>
                  <ToastClose />
                </Toast>
              </StaticToasts>
            </div>
          </VariantExample>

          <VariantExample
            name="Fire a real one"
            code={`const { toast } = useToast();\ntoast({ variant: 'success', title: 'Saved' });`}
            fill
          >
            <div className="flex w-full flex-col gap-md-2">
              <p className="text-body-xs text-text-caption">
                These are real — they appear bottom-right and leave on their own. They only work because this page
                mounts its own <code className="font-mono">&lt;Toaster /&gt;</code>; the app shell doesn&apos;t have
                one yet, so <code className="font-mono">toast()</code> shows nothing anywhere else.
              </p>
              <div className="flex flex-wrap gap-md-2">
                <Button
                  variant="soft"
                  onClick={() =>
                    toast({
                      variant: 'success',
                      title: 'Client saved',
                      description: 'MonkeySports is live across all four channels.',
                    })
                  }
                >
                  Show success toast
                </Button>
                <Button
                  variant="soft"
                  onClick={() =>
                    toast({
                      variant: 'error',
                      title: "Couldn't save client",
                      description: 'The Google Ads connection timed out. Nothing was changed.',
                    })
                  }
                >
                  Show error toast
                </Button>
                <Button
                  variant="soft"
                  onClick={() =>
                    toast({
                      title: 'Alert paused',
                      description: 'CPC spike alerts are off for MonkeySports.',
                      action: <ToastAction altText="Undo pausing the alert">Undo</ToastAction>,
                    })
                  }
                >
                  With an action
                </Button>
              </div>
            </div>
          </VariantExample>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Code snippet">
        <CodeBlock code={PREVIEW_CODE} />
      </ShowcaseSection>

      <ShowcaseSection title="When to use it" tone="muted">
        <div className="space-y-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <p>
            <span className="font-medium text-text-primary">
              A toast needs a mounted <InlineCode>&lt;Toaster /&gt;</InlineCode>, and the app doesn&apos;t have one
              yet.
            </span>{' '}
            <InlineCode>toast()</InlineCode> only puts the message in a store; the Toaster is what draws it. Until one
            is mounted in the app shell, a <InlineCode>toast()</InlineCode> call in a module shows nothing — use an{' '}
            <InlineCode>Alert</InlineCode> for feedback there for now.
          </p>
          <p>
            <span className="font-medium text-text-primary">
              Toast is about what just happened; Alert is about what you&apos;re looking at.
            </span>{' '}
            &ldquo;Saved&rdquo;, &ldquo;Export queued&rdquo;, &ldquo;Alert paused&rdquo; — those are events, and they
            leave. &ldquo;This client has no conversion tracking&rdquo; is a fact about the page, so it stays inline as
            an <InlineCode>Alert</InlineCode>. The test is simple: if it should still be true after five seconds, it
            isn&apos;t a toast.
          </p>
          <p>
            <span className="font-medium text-text-primary">Never put something that must be read in a toast.</span>{' '}
            It disappears, it can be missed entirely, and it&apos;s the wrong place for anything the person has to act
            on. A failure that needs a decision belongs in an <InlineCode>Alert</InlineCode> or a{' '}
            <InlineCode>ConfirmDialog</InlineCode>. A failure they can only acknowledge is fine as an error toast.
          </p>
          <p>
            <span className="font-medium text-text-primary">One action, at most.</span> &ldquo;Undo&rdquo; and
            &ldquo;View&rdquo; are the whole vocabulary. If the person needs to choose between things, they need
            something that waits for them.
          </p>
          <p>
            <span className="font-medium text-text-primary">Don&apos;t toast what&apos;s already visible.</span> If a
            row disappears when it&apos;s deleted, the row disappearing is the confirmation. A toast on top of that is a
            second announcement of the same event. Toast the things the screen can&apos;t show — a background job, a
            save that produced no visible change, an undo that&apos;s still available.
          </p>
          <p>
            <span className="font-medium text-text-primary">Three at a time, then the oldest drops.</span> A stack
            deeper than that stops being feedback and starts being a log. If an operation produces one toast per item,
            toast the summary instead.
          </p>
        </div>
      </ShowcaseSection>

      <ShowcaseSection title="Accessibility" tone="muted">
        <ul className="list-disc space-y-md pl-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <li>
            Radix announces each toast in a live region, so it&apos;s read without stealing focus — important, because
            a toast arriving mid-typing must not move the cursor.
          </li>
          <li>
            An action needs <InlineCode>altText</InlineCode>: it describes the action for people who can&apos;t reach
            the button before the toast leaves. &ldquo;Undo&rdquo; alone isn&apos;t enough.
          </li>
          <li>
            The icon and the wording both carry the meaning. A red toast with no words is a colour, not a message.
          </li>
          <li>
            F8 moves focus to the toast viewport from anywhere, and toasts pause while hovered or focused — nothing
            vanishes while it&apos;s being read.
          </li>
          <li>
            Five seconds is the default and the floor. A long message needs longer; if it needs much longer, it
            wasn&apos;t a toast.
          </li>
        </ul>
      </ShowcaseSection>

      <ShowcaseSection title="Not wired up yet" tone="muted">
        <div className="space-y-md-2 text-body-sm leading-relaxed text-text-subtitle">
          <p>
            The component and the <InlineCode>toast()</InlineCode> function are finished, and this page mounts its own{' '}
            <InlineCode>&lt;Toaster /&gt;</InlineCode> so the demo above is real. The app shell doesn&apos;t mount one
            yet, so everywhere else <InlineCode>toast()</InlineCode> does nothing. When toasts are switched on for the
            app, it&apos;s this one line at the root:
          </p>
          <CodeBlock code={MOUNT_CODE} />
        </div>
      </ShowcaseSection>
    </div>
  );
};

export default ToastPage;
