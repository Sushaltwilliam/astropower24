export type Role = 'customer' | 'astrologer' | 'admin';

export interface User {
  id: number;
  role: Role;
  name: string;
  phone: string | null;
  email: string | null;
  gender: string | null;
  birth_date: string | null;
  birth_time: string | null;
  birth_place: string | null;
  wallet_paise: number;
  astrologer_id: number | null;
  astrologer_status: string | null;
  daily_horoscope: boolean;
  state?: string | null;
  country?: string | null;
  free_minutes_available?: number;
  min_balance_minutes?: number;
}

export interface FamilyProfile {
  id: number;
  name: string;
  relation: string;
  gender: string | null;
  birth_date: string;
  birth_time: string | null;
  birth_place: string | null;
}

export interface Horoscope {
  sign: string;
  english: string;
  element: string;
  day: string;
  text: string;
  lucky_colour: string;
  lucky_number: number;
  written_by_team: boolean;
}

export interface Astrologer {
  id: number;
  display_name: string;
  photo_url: string;
  bio: string;
  skills: string[];
  topics: string[];
  languages: string[];
  experience_years: number;
  chat_rate_paise: number;
  call_rate_paise: number;
  is_online: boolean;
  is_busy: boolean;
  /** Sessions completed in the last 7 days; only on the profile endpoint. */
  week_consultations?: number;
  /** Completed sessions and minutes by channel (public list and profile). */
  total_consultations?: number;
  followers?: number;
  waiting?: number;  // customers in this astrologer's waitlist
  avg_session_minutes?: number;
  sponsored?: boolean;
  chat_minutes?: number;
  call_minutes?: number;
  rating_avg: number;
  rating_count: number;
  total_minutes: number;
  // private fields (astrologer's own profile / admin)
  status?: string;
  kyc_id_type?: string;
  kyc_id_number?: string;
  has_kyc_document?: boolean;
  bank_account?: string;
  bank_ifsc?: string;
  bank_changed_at?: string | null;
  bank_recently_changed?: boolean;
  callerdesk_state?: string; // admin only, when phone calls go through CallerDesk: active | inactive | skipped: … | error: …
  callerdesk_member_id?: string;
  earnings_paise?: number;
  paid_out_paise?: number;
  phone?: string | null;
  email?: string | null;
}

export type ConsultationStatus = 'requested' | 'connecting' | 'active' | 'ended' | 'rejected' | 'missed' | 'cancelled';

export interface Consultation {
  id: number;
  kind: 'chat' | 'call';
  topic?: string | null;
  status: ConsultationStatus;
  rate_paise: number;
  requested_at: string;
  started_at: string | null;
  ended_at: string | null;
  end_reason: string;
  billed_minutes: number;
  billed_seconds: number;
  amount_paise: number;
  refunded: boolean;
  astrologer_share_paise?: number;
  call_mode?: 'phone';  // a masked phone call through CallerDesk
  call_from?: string;   // the virtual number both phones show
  has_recording?: boolean;
  max_seconds?: number;
  reviewed?: boolean;
  free_minutes: number;
  spend_limit_paise: number | null;
  remedies: string;
  for_profile: { name: string; relation: string } | null;
  astrologer: { id: number; display_name: string; photo_url: string };
  customer: { id: number; name: string; gender: string | null; birth_date: string | null; birth_time: string | null; birth_place: string | null };
}

export interface Message {
  id: number;
  sender_id: number | null;
  body: string;
  created_at: string;
}

/** A testimonial from an astrologer's client outside the app: shown apart from reviews, never counted in ratings. */
export interface Testimonial { id: number; author: string; place: string; text: string; source: string; created_at: string }
