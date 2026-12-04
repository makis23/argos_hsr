// apps/client/src/components/ui/index.ts
// The design-system kit. Build screens from these; import from '@/components/ui'.
// Live catalogue: Dev Tools → UI.

// Page layout
export { Page, PageHeader, PageToolbar, Section } from './page';

// Actions
export { Button, IconButton, ButtonGroup } from './button';
export type { ButtonVariant, ButtonSize } from './button';
export * from './dropdown-menu';

// Form controls
export { Input, SearchInput } from './input';
export { Textarea } from './textarea';
export { Label } from './label';
export { FormField } from './form-field';
export { Checkbox, CheckboxBox } from './Checkbox';
export { Radio, RadioGroup } from './radio';
export type { RadioOption } from './radio';
export { Toggle } from './Toggle';
export type { ToggleSize } from './Toggle';
export { Dropdown } from './Dropdown';
export type { DropdownOption, DropdownOptionGroup } from './Dropdown';
export { MultiSelect } from './multi-select';
export { Combobox } from './combobox';
export { Calendar } from './calendar';
export { DatePicker, DateRangePicker, DATE_PRESETS, formatRange } from './date-picker';
export type { DateRange, DateRangePreset } from './date-picker';
export * from './select';

// Overlays
export { Modal, ConfirmDialog } from './modal';
export * from './dialog';
export * from './popover';
export * from './tooltip';

// Data display
export { DataTable } from './data-table';
export type { DataTableColumn } from './data-table';
export * from './table';
export { Pagination } from './pagination';
export { Badge } from './badge';
export type { BadgeVariant, BadgeAppearance, BadgeShape, BadgeSize } from './badge';
export * from './card';
export * from './tabs';
export { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from './accordion';
export { Divider } from './divider';
export { StatTile } from './stat-tile';
export type { StatPolarity } from './stat-tile';
export * from './chart';
export { CopyButton } from './copy-button';
export { Kbd, MOD_KEY_LABEL } from './kbd';
export {
  CommandPalette,
  CommandPaletteTrigger,
  useCommandPalette,
  rankCommandItems,
} from './command-palette';
export type { CommandItem } from './command-palette';

// Feedback
export { Alert } from './alert';
export type { AlertVariant } from './alert';
export { EmptyState, StateMessage, NoResults, ErrorState } from './empty-state';
export { Spinner } from './spinner';
export type { SpinnerSize } from './spinner';
export { Skeleton, SkeletonText, LoadingRegion } from './skeleton';
export { Loading } from './Loading';
export { Progress } from './progress';
export type { ProgressTone } from './progress';
export * from './toast';
export { Toaster } from './toaster';
