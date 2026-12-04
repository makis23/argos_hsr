// apps/client/src/modules/dev-tools/ui/registry.tsx
import type { FC } from 'react';
import ButtonsPage from './pages/ButtonsPage';
import BadgesPage from './pages/BadgesPage';
import FormFieldsPage from './pages/FormFieldsPage';
import TablesPage from './pages/TablesPage';
import DataTablePage from './pages/DataTablePage';
import ChartsPage from './pages/ChartsPage';
import CardsPage from './pages/CardsPage';
import ModalPage from './pages/ModalPage';
import MenusPage from './pages/MenusPage';
import PageLayoutPage from './pages/PageLayoutPage';
import FilterPanelPage from './pages/FilterPanelPage';
import LoadingStatesPage from './pages/LoadingStatesPage';
import CheckboxPage from './pages/CheckboxPage';
import RadioPage from './pages/RadioPage';
import DatePickerPage from './pages/DatePickerPage';
import TogglePage from './pages/TogglePage';
import ColorsPage from './pages/ColorsPage';
import TypographyPage from './pages/TypographyPage';
import SpacingPage from './pages/SpacingPage';
import IconographyPage from './pages/IconographyPage';
import AlertPage from './pages/AlertPage';
import StatesPage from './pages/StatesPage';
import TooltipPage from './pages/TooltipPage';
import AccordionPage from './pages/AccordionPage';
import TabsPage from './pages/TabsPage';
import ToastPage from './pages/ToastPage';
import StatTilePage from './pages/StatTilePage';
import CommandPalettePage from './pages/CommandPalettePage';

interface ShowcaseEntry {
  /** Value matched against the ?component= query-string param. */
  id: string;
  name: string;
  Page: FC;
}

// The grid and the ?component= lookup in UIPage.tsx both come from this list, so a new
// page only has to be added here.
export const SHOWCASE_ENTRIES: ShowcaseEntry[] = [
  { id: 'filter-panel', name: 'Filter Panel', Page: FilterPanelPage },
  { id: 'page-layout', name: 'Page Layout', Page: PageLayoutPage },
  { id: 'buttons', name: 'Buttons', Page: ButtonsPage },
  { id: 'badges', name: 'Badges', Page: BadgesPage },
  { id: 'form-fields', name: 'Form Fields', Page: FormFieldsPage },
  { id: 'command-palette', name: 'Command Palette', Page: CommandPalettePage },
  { id: 'date-picker', name: 'Date Picker', Page: DatePickerPage },
  { id: 'tables', name: 'Tables', Page: TablesPage },
  { id: 'data-table', name: 'Data Table', Page: DataTablePage },
  { id: 'charts', name: 'Charts', Page: ChartsPage },
  { id: 'cards', name: 'Cards', Page: CardsPage },
  { id: 'modal', name: 'Modal', Page: ModalPage },
  { id: 'menus', name: 'Menus & Popover', Page: MenusPage },
  { id: 'loading-states', name: 'Loading States', Page: LoadingStatesPage },
  { id: 'alerts', name: 'Alerts', Page: AlertPage },
  { id: 'states', name: 'Empty & Error States', Page: StatesPage },
  { id: 'toasts', name: 'Toast', Page: ToastPage },
  { id: 'tooltip', name: 'Tooltip', Page: TooltipPage },
  { id: 'accordion', name: 'Accordion', Page: AccordionPage },
  { id: 'tabs', name: 'Tabs', Page: TabsPage },
  { id: 'stat-tile', name: 'Stat Tile', Page: StatTilePage },
  { id: 'checkbox', name: 'Checkbox', Page: CheckboxPage },
  { id: 'radio', name: 'Radio', Page: RadioPage },
  { id: 'toggle', name: 'Toggle', Page: TogglePage },
  { id: 'colors', name: 'Colors', Page: ColorsPage },
  { id: 'typography', name: 'Typography', Page: TypographyPage },
  { id: 'spacing', name: 'Spacing', Page: SpacingPage },
  { id: 'iconography', name: 'Iconography', Page: IconographyPage },
];
