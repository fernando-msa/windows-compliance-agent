import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '../../../../../backend/lib/supabase';
import PDFDocument from 'pdfkit';

export async function GET(request: NextRequest) {
  try {
    // 1. Fetch data from database
    const { data: agents, error: agentsError } = await supabase
      .from('agents')
      .select('*')
      .order('hostname', { ascending: true });

    if (agentsError) throw agentsError;

    const { data: metrics, error: metricsError } = await supabase
      .from('compliance_metrics')
      .select('*')
      .order('collected_at', { ascending: false });

    if (metricsError) throw metricsError;

    const { data: alerts, error: alertsError } = await supabase
      .from('alerts')
      .select('*')
      .order('created_at', { ascending: false });

    if (alertsError) throw alertsError;

    // Filter to latest metrics per agent
    const latestMetricsMap: { [key: string]: any } = {};
    if (metrics) {
      metrics.forEach((m) => {
        if (!latestMetricsMap[m.agent_id]) {
          latestMetricsMap[m.agent_id] = m;
        }
      });
    }

    // 2. Create PDF document in memory
    const doc = new PDFDocument({
      size: 'A4',
      margin: 50,
      info: {
        Title: 'Relatorio de Conformidade ISO 27001 - Servidores Windows',
        Author: 'Agente de Conformidade Automatica',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(chunk));

    // Wait for the PDF writing to complete
    const pdfPromise = new Promise<Buffer>((resolve, reject) => {
      doc.on('end', () => {
        resolve(Buffer.concat(chunks));
      });
      doc.on('error', (err) => {
        reject(err);
      });
    });

    // 3. Document Header (Cover Page / Top Section)
    doc.fillColor('#020617'); // Dark slate primary background theme
    doc.rect(0, 0, 595, 120).fill();

    doc.fillColor('#10b981'); // Emerald green primary color
    doc.fontSize(20).font('Helvetica-Bold').text('AUDITORIA DE CONFORMIDADE - ISO/IEC 27001', 50, 40);
    
    doc.fillColor('#94a3b8'); // Slate text
    doc.fontSize(10).font('Helvetica').text('Relatorio Automatizado de Integridade e Seguranca de Servidores Windows', 50, 68);
    doc.text(`Data do Relatorio: ${new Date().toLocaleString('pt-BR')}`, 50, 82);

    // Reset layout
    doc.fillColor('#0f172a');
    doc.y = 150;

    // Executive Summary Section
    doc.fontSize(14).font('Helvetica-Bold').fillColor('#0f172a').text('1. Resumo Executivo', 50, doc.y);
    doc.moveTo(50, doc.y + 4).lineTo(545, doc.y + 4).strokeColor('#cbd5e1').stroke();
    doc.y += 15;

    const totalServers = agents?.length || 0;
    
    // Count online
    let onlineServers = 0;
    const fifteenMinutesAgo = Date.now() - 15 * 60 * 1000;
    agents?.forEach((a) => {
      if (new Date(a.last_seen_at).getTime() > fifteenMinutesAgo) {
        onlineServers++;
      }
    });

    // Compliance rate
    let totalChecks = 0;
    let passedChecks = 0;
    Object.values(latestMetricsMap).forEach((m) => {
      const statuses = [m.a921_status, m.a1261_status, m.a1221_status, m.a1617_status, m.a1711_status];
      totalChecks += statuses.length;
      passedChecks += statuses.filter((s) => s === 'PASS').length;
    });
    const complianceRate = totalChecks > 0 ? Math.round((passedChecks / totalChecks) * 100) : 100;
    const openAlerts = alerts?.filter((al) => !al.resolved).length || 0;

    doc.fontSize(10).font('Helvetica').fillColor('#334155');
    doc.text(`Este relatorio consolida os dados de conformidade coletados automaticamente dos servidores Windows. Atualmente, o sistema monitora um total de ${totalServers} servidor(es), dos quais ${onlineServers} estao online.`);
    doc.y += 10;
    doc.text(`Taxa Geral de Conformidade ISO 27001: ${complianceRate}%`);
    doc.text(`Total de Alertas de Seguranca Ativos: ${openAlerts}`);
    doc.y += 20;

    // 4. Server Compliance List (Table)
    doc.fontSize(14).font('Helvetica-Bold').fillColor('#0f172a').text('2. Status dos Servidores Monitorados', 50, doc.y);
    doc.moveTo(50, doc.y + 4).lineTo(545, doc.y + 4).strokeColor('#cbd5e1').stroke();
    doc.y += 15;

    // Draw Table Headers
    const tableTop = doc.y;
    doc.fontSize(9).font('Helvetica-Bold').fillColor('#475569');
    doc.text('Hostname', 50, tableTop);
    doc.text('Endereco IP', 150, tableTop);
    doc.text('Versao do SO', 250, tableTop);
    doc.text('Ultima Coleta', 400, tableTop);
    doc.text('Status', 495, tableTop);
    doc.moveTo(50, tableTop + 12).lineTo(545, tableTop + 12).strokeColor('#94a3b8').stroke();
    
    doc.y = tableTop + 18;

    agents?.forEach((agent) => {
      const isOnline = new Date(agent.last_seen_at).getTime() > fifteenMinutesAgo;
      const latestMetric = latestMetricsMap[agent.id];
      const overallStatus = latestMetric ? latestMetric.overall_status : 'N/A';

      doc.fontSize(9).font('Helvetica').fillColor('#334155');
      doc.text(agent.hostname, 50, doc.y);
      doc.text(agent.ip_address, 150, doc.y);
      
      // Truncate OS Version to fit
      let os = agent.os_version;
      if (os.length > 25) os = os.substring(0, 23) + '...';
      doc.text(os, 250, doc.y);
      
      doc.text(new Date(agent.last_seen_at).toLocaleString('pt-BR'), 400, doc.y);
      
      // Color status based on value
      if (overallStatus === 'PASS') {
        doc.fillColor('#059669').font('Helvetica-Bold').text('PASS', 495, doc.y);
      } else if (overallStatus === 'WARN') {
        doc.fillColor('#d97706').font('Helvetica-Bold').text('WARN', 495, doc.y);
      } else {
        doc.fillColor('#dc2626').font('Helvetica-Bold').text('FAIL', 495, doc.y);
      }
      
      doc.y += 15;
    });

    doc.y += 20;

    // 5. Compliance Breakdown Details
    doc.fontSize(14).font('Helvetica-Bold').fillColor('#0f172a').text('3. Detalhamento por Controle ISO 27001', 50, doc.y);
    doc.moveTo(50, doc.y + 4).lineTo(545, doc.y + 4).strokeColor('#cbd5e1').stroke();
    doc.y += 15;

    const controls = [
      { code: 'A.9.2.1', name: 'Gestao de Acesso do Usuario (Usuarios Inativos)', desc: 'Contas locais ativas sem logon nos ultimos 90 dias' },
      { code: 'A.12.6.1', name: 'Gerenciamento de Vulnerabilidades Tecnicas', desc: 'Sistemas com Windows Update pendente ha mais de 30 dias' },
      { code: 'A.12.2.1', name: 'Protecao contra Malware', desc: 'Estado do Antivirus (Defender) e scans nos ultimos 7 dias' },
      { code: 'A.16.1.7', status: 'PASS', name: 'Registro de Eventos e Auditoria', desc: 'Identificacao de eventos de seguranca criticos nas ultimas 24h' },
      { code: 'A.17.1.1', name: 'Copias de Seguranca (Backup)', desc: 'Sucesso nas rotinas de backup nas ultimas 24h' }
    ];

    controls.forEach((ctrl) => {
      doc.fontSize(10).font('Helvetica-Bold').fillColor('#0f172a').text(`${ctrl.code}: ${ctrl.name}`, 50, doc.y);
      doc.fontSize(8.5).font('Helvetica-Oblique').fillColor('#64748b').text(ctrl.desc, 50, doc.y);
      doc.y += 10;

      // List servers failing/warning this check
      let hasIssues = false;
      agents?.forEach((agent) => {
        const metric = latestMetricsMap[agent.id];
        if (!metric) return;

        let checkStatus = 'PASS';
        let checkDetails: any = null;

        if (ctrl.code === 'A.9.2.1') { checkStatus = metric.a921_status; checkDetails = metric.a921_details; }
        else if (ctrl.code === 'A.12.6.1') { checkStatus = metric.a1261_status; checkDetails = metric.a1261_details; }
        else if (ctrl.code === 'A.12.2.1') { checkStatus = metric.a1221_status; checkDetails = metric.a1221_details; }
        else if (ctrl.code === 'A.16.1.7') { checkStatus = metric.a1617_status; checkDetails = metric.a1617_details; }
        else if (ctrl.code === 'A.17.1.1') { checkStatus = metric.a1711_status; checkDetails = metric.a1711_details; }

        if (checkStatus !== 'PASS') {
          hasIssues = true;
          doc.fontSize(8.5).font('Helvetica').fillColor('#334155');
          let detailStr = '';
          if (ctrl.code === 'A.9.2.1') {
            detailStr = `Usuarios inativos: ${Array.isArray(checkDetails) ? checkDetails.map((u: any) => u.Username).join(', ') : 'N/A'}`;
          } else if (ctrl.code === 'A.12.6.1') {
            detailStr = `Updates pendentes: ${checkDetails?.pending_count || 0}. Ultimo sucesso: ${checkDetails?.last_successful_update || 'N/A'}`;
          } else if (ctrl.code === 'A.12.2.1') {
            detailStr = `Scan Quick: ${checkDetails?.quick_scan_age_days} dias, Defender: ${checkDetails?.antivirus_enabled ? 'Ativo' : 'Inativo'}`;
          } else if (ctrl.code === 'A.16.1.7') {
            detailStr = `Falhas de Login (4625): ${checkDetails?.counts?.['4625'] || 0}, Contas Criadas (4720): ${checkDetails?.counts?.['4720'] || 0}`;
          } else if (ctrl.code === 'A.17.1.1') {
            detailStr = `Erro: ${checkDetails?.error || 'Rotina de backup falhou ou arquivo de log ausente'}`;
          }
          
          doc.text(`  - Server: ${agent.hostname} [${checkStatus}] - ${detailStr}`, 60, doc.y);
          doc.y += 12;
        }
      });

      if (!hasIssues) {
        doc.fontSize(8.5).font('Helvetica').fillColor('#059669').text('  - Todos os servidores estao em conformidade para este controle.', 60, doc.y);
        doc.y += 12;
      }
      doc.y += 8;
    });

    // Add page if needed
    if (doc.y > 600) {
      doc.addPage();
    } else {
      doc.y += 20;
    }

    // 6. Active Alerts Log
    doc.fontSize(14).font('Helvetica-Bold').fillColor('#0f172a').text('4. Registro de Alertas e Incidentes Recentes', 50, doc.y);
    doc.moveTo(50, doc.y + 4).lineTo(545, doc.y + 4).strokeColor('#cbd5e1').stroke();
    doc.y += 15;

    const activeAlerts = alerts?.filter((al) => !al.resolved) || [];
    if (activeAlerts.length === 0) {
      doc.fontSize(9).font('Helvetica').fillColor('#059669').text('Nenhum alerta critico ou incidente ativo no momento. Todos os controles estao em conformidade operacional.', 50, doc.y);
      doc.y += 20;
    } else {
      activeAlerts.forEach((alert) => {
        const agent = agents?.find((a) => a.id === alert.agent_id);
        doc.fontSize(8.5).font('Helvetica-Bold').fillColor(alert.severity === 'CRITICAL' ? '#dc2626' : '#d97706');
        doc.text(`[${alert.severity}] [${alert.check_code}] no servidor ${agent?.hostname || 'Desconhecido'}`, 50, doc.y);
        
        doc.font('Helvetica').fillColor('#334155');
        doc.text(`Mensagem: ${alert.message}`, 60, doc.y);
        if (alert.glpi_ticket_id) {
          doc.text(`Chamado GLPI Integrado: #${alert.glpi_ticket_id}`, 60, doc.y);
        }
        doc.y += 15;
      });
    }

    doc.y += 30;

    // 7. Audit Signature Section
    doc.fontSize(11).font('Helvetica-Bold').fillColor('#0f172a').text('Assinaturas e Validacoes', 50, doc.y);
    doc.moveTo(50, doc.y + 4).lineTo(545, doc.y + 4).strokeColor('#cbd5e1').stroke();
    doc.y += 30;

    const sigTop = doc.y;
    doc.moveTo(50, sigTop).lineTo(220, sigTop).strokeColor('#94a3b8').stroke();
    doc.moveTo(375, sigTop).lineTo(545, sigTop).strokeColor('#94a3b8').stroke();

    doc.fontSize(8.5).font('Helvetica').fillColor('#64748b');
    doc.text('Responsavel Tecnico / Infraestrutura', 50, sigTop + 6);
    doc.text('Assinatura / Data', 50, sigTop + 18);

    doc.text('Auditor Interno / Conformidade ISO 27001', 375, sigTop + 6);
    doc.text('Assinatura / Data', 375, sigTop + 18);

    // End Document
    doc.end();

    // Stream document
    const pdfBuffer = await pdfPromise;

    return new NextResponse(pdfBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="Relatorio_Conformidade_ISO_27001.pdf"',
        'Content-Length': String(pdfBuffer.length),
      },
    });
  } catch (error: any) {
    console.error('Error generating compliance PDF report:', error);
    return NextResponse.json(
      { error: 'Failed to generate PDF audit report', details: error.message },
      { status: 500 }
    );
  }
}
