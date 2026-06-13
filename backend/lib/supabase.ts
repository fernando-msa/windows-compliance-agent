import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
// On the backend server side, we use the service role key to bypass Row Level Security (RLS) for modifications
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

if (!supabaseUrl || !supabaseKey) {
  console.warn(
    'Supabase configuration missing: Please check NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or NEXT_PUBLIC_SUPABASE_ANON_KEY) env variables.'
  );
}

// Instantiate client
export const supabase = createClient(supabaseUrl, supabaseKey);

// --- TS Interfaces matching schema.sql tables ---

export interface Agent {
  id: string;
  hostname: string;
  ip_address: string;
  os_version: string;
  last_seen_at: string;
  created_at: string;
  status?: 'online' | 'offline'; // Calculated via views/time checks in UI
}

export interface ComplianceMetrics {
  id: string;
  agent_id: string;
  collected_at: string;
  
  // A.9.2.1: Inactive Users
  a921_status: 'PASS' | 'WARN' | 'FAIL';
  a921_details: any;

  // A.12.6.1: Windows Update
  a1261_status: 'PASS' | 'WARN' | 'FAIL';
  a1261_details: any;

  // A.12.2.1: Antivirus (Windows Defender)
  a1221_status: 'PASS' | 'WARN' | 'FAIL';
  a1221_details: any;

  // A.16.1.7: Security Events
  a1617_status: 'PASS' | 'WARN' | 'FAIL';
  a1617_details: any;

  // A.17.1.1: Backup Success
  a1711_status: 'PASS' | 'WARN' | 'FAIL';
  a1711_details: any;

  overall_status: 'PASS' | 'WARN' | 'FAIL';
  created_at: string;
}

export interface Alert {
  id: string;
  agent_id: string;
  metric_id?: string;
  check_code: string; // e.g. 'A.9.2.1'
  severity: 'WARN' | 'CRITICAL';
  message: string;
  resolved: boolean;
  glpi_ticket_id?: string;
  created_at: string;
  resolved_at?: string;
}
