import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

// Helper function to verify API key / JWT (same as collect/route.ts)
function authenticateRequest(request: NextRequest): boolean {
  const authHeader = request.headers.get('Authorization') || request.headers.get('X-API-Key');
  if (!authHeader) return false;

  const secret = process.env.API_JWT_SECRET;
  if (!secret) return false;

  const token = authHeader.replace('Bearer ', '').trim();
  if (token === secret) return true;

  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false;

    const [headerB64, payloadB64, signatureB64] = parts;
    const hmac = crypto.createHmac('sha256', secret);
    hmac.update(`${headerB64}.${payloadB64}`);
    const expectedSignature = hmac.digest('base64url');

    return signatureB64 === expectedSignature;
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  // 1. Authenticate internally
  if (!authenticateRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const {
      alertId,
      agentHostname,
      agentIp,
      checkCode,
      checkName,
      severity,
      message,
      collectedAt,
    } = body;

    if (!alertId || !agentHostname || !checkCode || !severity) {
      return NextResponse.json({ error: 'Bad Request: Missing alert fields' }, { status: 400 });
    }

    const glpiUrl = process.env.GLPI_URL;
    const glpiAppToken = process.env.GLPI_APP_TOKEN;
    const glpiUserToken = process.env.GLPI_USER_TOKEN;

    // Check if GLPI settings are configured. If not, operate in mock mode.
    if (!glpiUrl || !glpiAppToken || !glpiUserToken) {
      const mockTicketId = `MOCK-GLPI-${Math.floor(100000 + Math.random() * 900000)}`;
      console.log(
        `[GLPI Mock Mode] Alert raised: ${checkCode} on ${agentHostname}. Ticket created: ${mockTicketId}`
      );
      return NextResponse.json({
        success: true,
        mock: true,
        ticketId: mockTicketId,
        message: 'GLPI is not configured. Operando em modo Mock.',
      });
    }

    // Format Ticket Title and Description
    const ticketTitle = `[ISO 27001] Alerta ${checkCode} - Servidor ${agentHostname}`;
    const ticketDescription = `
      <h2>Alerta de Conformidade ISO 27001</h2>
      <p><strong>Servidor:</strong> ${agentHostname}</p>
      <p><strong>Endereço IP:</strong> ${agentIp}</p>
      <p><strong>Norma/Requisito:</strong> ${checkCode} - ${checkName}</p>
      <p><strong>Severidade:</strong> ${severity === 'CRITICAL' ? 'ALTA (CRITICAL)' : 'MÉDIA (WARN)'}</p>
      <p><strong>Horário da Coleta:</strong> ${collectedAt}</p>
      <hr />
      <p><strong>Mensagem do Erro:</strong></p>
      <blockquote style="background: #f4f4f4; padding: 10px; border-left: 5px solid #d9534f;">
        ${message}
      </blockquote>
      <p><em>Este chamado foi gerado de forma automática pelo Sistema de Conformidade Windows.</em></p>
    `;

    // 1. Initialize GLPI Session
    const initSessionUrl = `${glpiUrl.replace(/\/$/, '')}/apirest.php/initSession`;
    const initResponse = await fetch(initSessionUrl, {
      method: 'POST',
      headers: {
        'App-Token': glpiAppToken,
        'Authorization': `user_token ${glpiUserToken}`,
      },
    });

    if (!initResponse.ok) {
      const errText = await initResponse.text();
      throw new Error(`Failed to initialize GLPI Session: ${initResponse.status} - ${errText}`);
    }

    const { session_token } = await initResponse.json();

    // 2. Create Ticket in GLPI
    const createTicketUrl = `${glpiUrl.replace(/\/$/, '')}/apirest.php/Ticket`;
    // Urgency & Impact mapping: CRITICAL = 5 (Very High), WARN = 3 (Medium)
    const urgencyLevel = severity === 'CRITICAL' ? 5 : 3;
    const impactLevel = severity === 'CRITICAL' ? 5 : 3;

    const ticketResponse = await fetch(createTicketUrl, {
      method: 'POST',
      headers: {
        'App-Token': glpiAppToken,
        'Session-Token': session_token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        input: {
          name: ticketTitle,
          content: ticketDescription,
          status: 1, // Status 1 = Novo (New)
          urgency: urgencyLevel,
          impact: impactLevel,
        },
      }),
    });

    let ticketData: any = {};
    if (ticketResponse.ok) {
      ticketData = await ticketResponse.json();
    } else {
      const errText = await ticketResponse.text();
      console.error(`Failed to register ticket in GLPI: ${ticketResponse.status} - ${errText}`);
    }

    // 3. Kill GLPI Session (Clean up)
    const killSessionUrl = `${glpiUrl.replace(/\/$/, '')}/apirest.php/killSession`;
    try {
      await fetch(killSessionUrl, {
        method: 'GET',
        headers: {
          'App-Token': glpiAppToken,
          'Session-Token': session_token,
        },
      });
    } catch (killErr) {
      console.warn('Warning: Failed to kill GLPI session:', killErr);
    }

    if (!ticketResponse.ok) {
      throw new Error(`GLPI ticket creation returned non-200 code.`);
    }

    return NextResponse.json({
      success: true,
      ticketId: ticketData.id || ticketData[0]?.id || 'unknown',
      message: 'Ticket criado com sucesso no GLPI.',
    });
  } catch (error: any) {
    console.error('Error integrating with GLPI REST API:', error);
    return NextResponse.json(
      { error: 'Failed to create GLPI ticket', details: error.message },
      { status: 500 }
    );
  }
}
