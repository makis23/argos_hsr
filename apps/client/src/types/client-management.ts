// Entity Types
interface Client {
  id?: number
  status: string
  company_name: string
  qb_client_id: number
}

interface Website {
  id?: number
  client_id: number
  domain: string
  stack_type: string | null
  status: string | null
  backend: string | null
  ga4: string | null
  gmc: string | null
  ga3: string | null
  stir_site_id: number | null
  slack_hook: string | null
}

interface AdPlatformAccount {
  id?: number
  ad_platform_id: number
  website_id: number
  account_number: string
  name: string
  status: string
}

interface AdTier {
  id?: number
  ad_platform_account_id: number
  name: string
  description: string | null
  group_name: string | null
  target: number
  status: string
}

// Form State Types
interface ClientFormState {
  id?: number
  status: string
  company_name: string
  qb_client_id: number
}

interface WebsiteFormState {
  client_id: number
  domain: string
  stack_type: string
  status: string
  backend: string
  ga4: string
  gmc: string
  ga3: string
  stir_site_id: number
  slack_hook: string
}

interface AdPlatformAccountFormState {
  ad_platform_id: number
  website_id: number
  account_number: string
  name: string
  status: string
}

interface AdTierFormState {
  ad_platform_account_id: number
  name: string
  description: string
  group_name: string
  target: number
  status: string
}

// Combined Form State
interface EntityFormState {
  client: ClientFormState
  websites: (WebsiteFormState & {
    adPlatformAccounts: (AdPlatformAccountFormState & {
      adTiers: AdTierFormState[]
    })[]
  })[]
}

// API Payload Type
interface EntityPayload {
  client: Client
  websites: (Website & {
    adPlatformAccounts: (AdPlatformAccount & {
      adTiers: AdTier[]
    })[]
  })[]
}

// Lookup Types
interface AdPlatform {
  id: number
  name: string
}
