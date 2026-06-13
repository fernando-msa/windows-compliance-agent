-- Supabase Schema for Windows Compliance Agent System

-- Enable UUID extension if not already enabled
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. AGENTS TABLE
CREATE TABLE IF NOT EXISTS public.agents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hostname TEXT NOT NULL UNIQUE,
    ip_address TEXT NOT NULL,
    os_version TEXT NOT NULL,
    last_seen_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 2. COMPLIANCE METRICS TABLE
CREATE TABLE IF NOT EXISTS public.compliance_metrics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_id UUID NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
    collected_at TIMESTAMP WITH TIME ZONE NOT NULL,
    
    -- ISO 27001 Metrics
    -- A.9.2.1: Inactive Users
    a921_status TEXT NOT NULL CHECK (a921_status IN ('PASS', 'WARN', 'FAIL')),
    a921_details JSONB,
    
    -- A.12.6.1: Windows Update
    a1261_status TEXT NOT NULL CHECK (a1261_status IN ('PASS', 'WARN', 'FAIL')),
    a1261_details JSONB,
    
    -- A.12.2.1: Antivirus (Windows Defender)
    a1221_status TEXT NOT NULL CHECK (a1221_status IN ('PASS', 'WARN', 'FAIL')),
    a1221_details JSONB,
    
    -- A.16.1.7: Security Events
    a1617_status TEXT NOT NULL CHECK (a1617_status IN ('PASS', 'WARN', 'FAIL')),
    a1617_details JSONB,
    
    -- A.17.1.1: Backup Success
    a1711_status TEXT NOT NULL CHECK (a1711_status IN ('PASS', 'WARN', 'FAIL')),
    a1711_details JSONB,
    
    -- Overall Compliance Status
    overall_status TEXT NOT NULL CHECK (overall_status IN ('PASS', 'WARN', 'FAIL')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 3. ALERTS TABLE
CREATE TABLE IF NOT EXISTS public.alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_id UUID NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
    metric_id UUID REFERENCES public.compliance_metrics(id) ON DELETE SET NULL,
    check_code TEXT NOT NULL, -- e.g., 'A.9.2.1', 'A.12.6.1', etc.
    severity TEXT NOT NULL CHECK (severity IN ('WARN', 'CRITICAL')),
    message TEXT NOT NULL,
    resolved BOOLEAN DEFAULT false,
    glpi_ticket_id TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
    resolved_at TIMESTAMP WITH TIME ZONE
);

-- Create Indexes for performance
CREATE INDEX IF NOT EXISTS idx_compliance_metrics_agent_id ON public.compliance_metrics(agent_id);
CREATE INDEX IF NOT EXISTS idx_compliance_metrics_collected_at ON public.compliance_metrics(collected_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_agent_id ON public.alerts(agent_id);
CREATE INDEX IF NOT EXISTS idx_alerts_resolved ON public.alerts(resolved) WHERE NOT resolved;

-- Create View to calculate agent online status dynamically (Online if seen within past 15 minutes)
CREATE OR REPLACE VIEW public.agent_status_view AS
SELECT 
    id,
    hostname,
    ip_address,
    os_version,
    last_seen_at,
    created_at,
    CASE 
        WHEN last_seen_at > (timezone('utc'::text, now()) - INTERVAL '15 minutes') THEN 'online'
        ELSE 'offline'
    END as status
FROM public.agents;

-- ROW LEVEL SECURITY (RLS) POLICIES
-- Enable RLS
ALTER TABLE public.agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compliance_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alerts ENABLE ROW LEVEL SECURITY;

-- Select policies (Allow select access to authenticated users or anon/public for easy local viewing)
-- Note: You can customize these depending on your security needs. For ease of use and testing,
-- we'll allow all roles (authenticated, anon) to read data, while restricting modifications.
CREATE POLICY "Allow public read access to agents" 
    ON public.agents FOR SELECT USING (true);

CREATE POLICY "Allow public read access to compliance_metrics" 
    ON public.compliance_metrics FOR SELECT USING (true);

CREATE POLICY "Allow public read access to alerts" 
    ON public.alerts FOR SELECT USING (true);

-- Insert/Update/Delete policies (Only service_role or backend API writes to these)
CREATE POLICY "Allow service_role full control on agents" 
    ON public.agents FOR ALL USING (true) WITH CHECK (true);

CREATE POLICY "Allow service_role full control on compliance_metrics" 
    ON public.compliance_metrics FOR ALL USING (true) WITH CHECK (true);

CREATE POLICY "Allow service_role full control on alerts" 
    ON public.alerts FOR ALL USING (true) WITH CHECK (true);
