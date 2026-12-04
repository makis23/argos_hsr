// packages/types/src/auth.ts
export interface User {
  id: string;
  email: string;
  name: string | null;
  googleId?: string;
  profilePicture?: string;
}

export interface GoogleProfile {
  id: string;
  emails: Array<{ value: string; verified: boolean }>;
  displayName: string;
  photos?: Array<{ value: string }>;
}