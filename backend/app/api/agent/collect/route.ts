import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '../../../lib/supabase';
import crypto from 'crypto';

// Helper function to verify API key / JWT
function authenticateRequest(request: NextRequest): boolean {
  const authHeader = request.headers.get('Authorization') || request.headers.get('X-API-Key');
  if (!authHeader) return false;

  const secret = process.env.API_JWT_SECRET;
  if (!secret) {
    console.error('API_JWT_SECRET is not set in backend environment variables.');
    return false;
  }

  const token = authHeader.replace('Bearer ', '').trim();

  // 1. Check if token is a direct match with the secret key
  if (token === secret) {
    return true;
  }

  // 2. Otherwise try to verify it as a signed HS256 JWT
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false;

    const [headerB64, payloadB64, signatureB64] = parts;
    
    // Verify signature
    const hmac = crypto.createHmac('sha256', secret);
    hmac.update(`${headerB64}.${payloadB64}`);
    const expectedSignature = hmac.digest('base64url');

    if (signatureB64 !== expectedSignature) {
      return false;
    }

    // Verify expiration if exp is present in payload
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64').toString());
    if (payload.exp && Date.now() >= payload.exp * 1000) {
      console.warn('JWT token has expired.');
      return false;
    }

    return true;
  } catch (error) {
    console.warn('JWT verification failed:', error);
    return false;
  }
}

export async function POST(request: NextRequest) {
  // 1. Authenticate Request
  if (!authenticateRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized: Invalid API Key or JWT' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const { hostname, ipAddress, osVersion, collectedAt, metrics } = body;

    // Validate request body
    if (!hostname || !ipAddress || !osVersion || !collectedAt || !metrics) {
      return NextResponse.json({ error: 'Bad Request: Missing required fields' }, { status: 400 });
    }

    // 2. Upsert Agent
    const { data: agent, error: agentError } = await supabase
      .from('agents')
      .upsert(
        {
          hostname,
          ip_address: ipAddress,
          os_version: osVersion,
          last_seen_at: collectedAt,
        },
        { onConflict: 'hostname' }
      )
      .select()
      .single();

    if (agentError || !agent) {
      console.error('Failed to upsert agent:', agentError);
      return NextResponse.json({ error: 'Database error while registering agent' }, { status: 500 });
    }

    // 3. Insert Compliance Metrics
    const { data: metricRecord, error: metricError } = await supabase
      .from('compliance_metrics')
      .insert({
        agent_id: agent.id,
        collected_at: collectedAt,
        a921_status: metrics.a921.status,
        a921_details: metrics.a921.details,
        a1261_status: metrics.a1261.status,
        a1261_details: metrics.a1261.details,
        a1221_status: metrics.a1221.status,
        a1221_details: metrics.a1221.details,
        a1617_status: metrics.a1617.status,
        a1617_details: metrics.a1617.details,
        a1711_status: metrics.a1711.status,
        a1711_details: metrics.a1711.details,
        overall_status: metrics.overallStatus,
      })
      .select()
      .single();

    if (metricError || !metricRecord) {
      console.error('Failed to insert compliance metrics:', metricError);
      return NextResponse.json({ error: 'Database error while saving metrics' }, { status: 500 });
    }

    // 4. Handle Alerts and Auto-Resolutions
    const checks = [
      { code: 'A.9.2.1', status: metrics.a921.status, name: 'Controle de Acesso - Contas Inativas' },
      { code: 'A.12.6.1', status: metrics.a1261.status, name: 'Gerenciamento de Vulnerabilidades Técnicas - Windows Update' },
      { code: 'A.12.2.1', status: metrics.a1221.status, name: 'Proteção contra Malware - Antivírus' },
      { code: 'A.16.1.7', status: metrics.a1617.status, name: 'Eventos de Segurança - Coleta de Logs' },
      { code: 'A.17.1.1', status: metrics.a1711.status, name: 'Controle de Backup - Cópias de Segurança' },
    ];

    for (const check of checks) {
      if (check.status === 'FAIL' || check.status === 'WARN') {
        // Query unresolved alert for this agent and check code
        const { data: existingAlert, error: alertQueryError } = await supabase
          .from('alerts')
          .select('id, glpi_ticket_id')
          .eq('agent_id', agent.id)
          .eq('check_code', check.code)
          .eq('resolved', false)
          .maybeSingle();

        if (alertQueryError) {
          console.error(`Error querying alert for ${check.code}:`, alertQueryError);
          continue;
        }

        // Raise new alert if it does not exist
        if (!existingAlert) {
          const severity = check.status === 'FAIL' ? 'CRITICAL' : 'WARN';
          const message = `Falha de conformidade na norma ${check.code} (${check.name}) detectada no servidor ${hostname}.`;

          const { data: newAlert, error: insertAlertError } = await supabase
            .from('alerts')
            .insert({
              agent_id: agent.id,
              metric_id: metricRecord.id,
              check_code: check.code,
              severity,
              message,
              resolved: false,
            })
            .select()
            .single();

          if (insertAlertError) {
            console.error('Failed to create alert:', insertAlertError);
          } else if (newAlert) {
            // Trigger GLPI Webhook/Integration
            try {
              const baseUrl = request.nextUrl.origin;
              const webhookUrl = `${baseUrl}/api/agent/glpi-webhook`;
              
              // Fire request to GLPI webhook API route
              const webhookResponse = await fetch(webhookUrl, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${process.env.API_JWT_SECRET}`,
                },
                body: JSON.stringify({
                  alertId: newAlert.id,
                  agentHostname: hostname,
                  agentIp: ipAddress,
                  checkCode: check.code,
                  checkName: check.name,
                  severity,
                  message,
                  collectedAt,
                }),
              });

              if (webhookResponse.ok) {
                const responseData = await webhookResponse.json();
                if (responseData.ticketId) {
                  // Update alert with GLPI Ticket ID
                  await supabase
                    .from('alerts')
                    .update({ glpi_ticket_id: String(responseData.ticketId) })
                    .eq('id', newAlert.id);
                }
              } else {
                const errText = await webhookResponse.text();
                console.warn(`GLPI webhook returned non-OK status: ${webhookResponse.status} - ${errText}`);
              }
            } catch (webhookErr) {
              console.error('Failed to trigger GLPI webhook route:', webhookErr);
            }
          }
        }
      } else {
        // Fix: resolve outstanding alerts if check passes
        const { error: resolveError } = await supabase
          .from('alerts')
          .update({
            resolved: true,
            resolved_at: new Date().toISOString(),
          })
          .eq('agent_id', agent.id)
          .eq('check_code', check.code)
          .eq('resolved', false);

        if (resolveError) {
          console.error(`Failed to auto-resolve alert for ${check.code}:`, resolveError);
        }
      }
    }

    return NextResponse.json({ success: true, agentId: agent.id, metricId: metricRecord.id });
  } catch (error: any) {
    console.error('Error in collect route:', error);
    return NextResponse.json({ error: 'Internal Server Error', details: error.message }, { status: 500 });
  }
}
