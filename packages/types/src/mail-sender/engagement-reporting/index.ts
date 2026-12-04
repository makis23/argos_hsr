// packages/types/src/engagement-reporting/index.ts

export interface EmailEngagementMetrics {
    id: string;
    subject: string;
    to: string[];
    from: string;
    created_at: string;
    last_event: string;
    opens: number;
    clicks: number;
    bounces: number;
    complaints: number;
    deliveries: number;
    thumbs_up: number;
    thumbs_down: number;
    total_opens: number;
    last_opened_at: string | null;
    last_clicked_at: string | null;
    feedback_status: 'positive' | 'negative' | 'none';
  }

  export interface EngagementEvent {
    id: string;
    email_id: string;
    type: 'email.sent' | 'email.delivered' | 'email.opened' | 'email.clicked' | 'email.bounced' | 'email.complained';
    created_at: string;
    data: {
      subject?: string;
      to?: string;
      from?: string;
      click?: {
        url: string;
        type: string;
      };
    };
  }
  
  export interface EngagementSummary {
    totalEmails: number;
    totalOpens: number;
    totalClicks: number;
    totalBounces: number;
    totalComplaints: number;
    totalDeliveries: number;
    openRate: number;
    clickRate: number;
    bounceRate: number;
    thumbsUpCount: number;
    thumbsDownCount: number;
    feedbackRate: number;
  }

  export interface EngagementPaginationInfo {
    currentPage: number;
    totalPages: number;
    totalItems: number;
    itemsPerPage: number;
  }