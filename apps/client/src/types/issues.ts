
import type { Status } from '@argos/types';

interface Issue {
  id: string;
  report_name: string;
  client: string;
  display_name: string;
  source: string;
  category: string;
  occurrences: number;
  impact: "High" | "Medium" | "Low";
  created_at: string;
  status: Status;
  action?: string;
  action_to_address?: string;
  occurrence?: number;
}

export const statusColors: Record<Status, string> = {
  Open: "bg-red-500",
  'Fix in Progress': "bg-blue-500",
  Resolved: "bg-green-500",
  Muted: "bg-gray-500",
}