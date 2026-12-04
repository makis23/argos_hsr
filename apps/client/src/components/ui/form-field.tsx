// apps/client/src/components/ui/form-field.tsx
import React, { useId } from 'react';
import { cn } from '@/lib/utils';
import { Label } from './label';

/** What a render-prop child receives to wire itself to the label and message. */
interface FormFieldControlProps {
  id: string;
  invalid: boolean;
  /** id of the hint/error line; pass it as aria-describedby. */
  describedBy?: string;
  /** id of the visible label (when there is one); pass it as aria-labelledby to group controls like RadioGroup. */
  labelId?: string;
  required?: boolean;
}

interface FormFieldProps {
  label?: React.ReactNode;
  /** id of the control, so clicking the label focuses it. With a render-prop child it is generated if omitted. */
  htmlFor?: string;
  /** Adds the red asterisk (and `required` for a render-prop child). */
  required?: boolean;
  /** Helper text under the control. */
  hint?: React.ReactNode;
  /** Error message under the control; replaces the hint. */
  error?: React.ReactNode;
  /** The control, or a function that receives { id, invalid, describedBy, labelId, required } to wire it up. */
  children: React.ReactNode | ((props: FormFieldControlProps) => React.ReactNode);
  className?: string;
}

/**
 * Label + control + hint/error, spaced like the Figma forms.
 *
 *   <FormField label="Title" htmlFor="title" required error={errors.title}>
 *     <Input id="title" invalid={!!errors.title} />
 *   </FormField>
 *
 *   <FormField label="Title" required error={errors.title}>
 *     {({ id, invalid, describedBy }) => <Input id={id} invalid={invalid} aria-describedby={describedBy} />}
 *   </FormField>
 *
 *   <FormField label="Mode">
 *     {({ labelId, describedBy }) => <RadioGroup aria-labelledby={labelId} aria-describedby={describedBy} … />}
 *   </FormField>
 */
export const FormField: React.FC<FormFieldProps> = ({ label, htmlFor, required, hint, error, children, className }) => {
  const generatedId = useId();
  const isRenderProp = typeof children === 'function';
  const controlId = htmlFor ?? (isRenderProp ? generatedId : undefined);
  const messageId = `${controlId ?? generatedId}-message`;
  const labelId = label ? `${controlId ?? generatedId}-label` : undefined;
  const message = error || hint;

  return (
    <div className={cn('flex flex-col gap-xs w-full', className)}>
      {label && (
        <Label id={labelId} htmlFor={controlId} required={required} className="flex">
          {label}
        </Label>
      )}
      {isRenderProp
        ? children({
            id: controlId as string,
            invalid: Boolean(error),
            describedBy: message ? messageId : undefined,
            labelId,
            required: required || undefined,
          })
        : children}
      {message && (
        <p
          id={messageId}
          // A validation failure is announced; a static hint is not.
          role={error ? 'alert' : undefined}
          className={cn('text-body-xs leading-4', error ? 'text-brand-error' : 'text-text-caption')}
        >
          {message}
        </p>
      )}
    </div>
  );
};
