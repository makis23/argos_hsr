export const ALLOWED_SOURCES = ['All', 'Lighthouse', 'AWR', 'Majestic', 'Screaming Frog', 'On-Page Optimizer'];
export const ALLOWED_CATEGORIES = ['All', 'Relevance', 'Ownership', 'Authority', 'Indexability'];
export const ALLOWED_PAGE_TYPES = ['All', 'pdp_page_count', 'list_page_count', 'home_page_count', 'other_page_count'];
export const ALLOWED_STATUSES = ['All','Open', 'Fix in Progress', 'Resolved', 'Muted'];

export const ALLOWED_SORT_FIELDS = ['created_at', 'title', 'category'];
export const ALLOWED_SORT_ORDER = ['ASC', 'DESC'];
export const SOURCE_TABLE_MAP: { [key: string]: string } = {
  Lighthouse: 'lighthouse_issues',
  AWR: 'awr_issues',
  Majestic: 'majestic_issues',
  'Screaming Frog': 'screamingfrog_issues',
  'On-Page Optimizer': 'poor_page_issues',
};
export const OCCURRENCES_TABLE_MAP: { [key: string]: string } = {
  Lighthouse: 'lighthouse_occurrences',
  AWR: 'awr_occurrences',
  Majestic: 'majestic_occurrences',
  'Screaming Frog': 'screamingfrog_occurrences',
  'On-Page Optimizer': 'poor_page_issues_view',
};



