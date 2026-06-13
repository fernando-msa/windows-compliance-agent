'use client';

import React, { useEffect, useState } from 'react';
import { supabase, Agent, ComplianceMetrics, Alert } from '../../../lib/supabase';

export default function ComplianceDashboard() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [metrics, setMetrics] = useState<ComplianceMetrics[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [searchHost, setSearchHost] = useState<string>('');

  // Fetch initial data
  const fetchData = async () => {
    try {
      // 1. Fetch all agents
      const { data: agentsData, error: agentsError } = await supabase
        .from('agents')
        .select('*')
        .order('hostname', { ascending: true });

      if (agentsError) throw agentsError;

      // 2. Fetch latest metrics run for each agent
      // Note: In postgres we can distinct on agent_id and sort by collected_at desc
      // But for simplicity of query, we can query the recent 100 runs and filter in JS, or select all recent
      const { data: metricsData, error: metricsError } = await supabase
        .from('compliance_metrics')
        .select('*')
        .order('collected_at', { ascending: false });

      if (metricsError) throw metricsError;

      // 3. Fetch alerts
      const { data: alertsData, error: alertsError } = await supabase
        .from('alerts')
        .select('*')
        .order('created_at', { ascending: false });

      if (alertsError) throw alertsError;

      // Filter to only get the latest metrics record per agent
      const latestMetricsMap: { [key: string]: ComplianceMetrics } = {};
      if (metricsData) {
        metricsData.forEach((m: ComplianceMetrics) => {
          if (!latestMetricsMap[m.agent_id]) {
            latestMetricsMap[m.agent_id] = m;
          }
        });
      }

      setAgents(agentsData || []);
      setMetrics(Object.values(latestMetricsMap));
      setAlerts(alertsData || []);
    } catch (err) {
      console.error('Error fetching dashboard data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();

    // Subscribe to realtime database channels
    const channel = supabase
      .channel('table-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'agents' }, () => {
        fetchData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'compliance_metrics' }, () => {
        fetchData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'alerts' }, () => {
        fetchData();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  // Helper: check if agent is online (seen in the last 15 minutes)
  const isAgentOnline = (lastSeen: string) => {
    const lastSeenTime = new Date(lastSeen).getTime();
    const fifteenMinutesAgo = Date.now() - 15 * 60 * 1000;
    return lastSeenTime > fifteenMinutesAgo;
  };

  // Calculations
  const onlineAgentsCount = agents.filter((a) => isAgentOnline(a.last_seen_at)).length;
  const offlineAgentsCount = agents.length - onlineAgentsCount;

  // Overall compliance rate: ratio of PASS status checks across all metrics
  let totalChecks = 0;
  let passedChecks = 0;
  metrics.forEach((m) => {
    const statuses = [m.a921_status, m.a1261_status, m.a1221_status, m.a1617_status, m.a1711_status];
    totalChecks += statuses.length;
    passedChecks += statuses.filter((s) => s === 'PASS').length;
  });
  const complianceRate = totalChecks > 0 ? Math.round((passedChecks / totalChecks) * 100) : 100;

  const openAlertsCount = alerts.filter((al) => !al.resolved).length;

  const handleExportPDF = () => {
    // Navigate or trigger download to the audit report generator route
    window.open('/api/export/report', '_blank');
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-950 text-white">
        <div className="flex flex-col items-center space-y-4">
          <div className="w-12 h-12 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
          <p className="text-slate-400 font-medium">Carregando métricas de conformidade...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans antialiased">
      {/* Navbar */}
      <header className="border-b border-slate-800 bg-slate-900/60 backdrop-blur-md sticky top-0 z-50 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div className="w-8 h-8 rounded-lg bg-emerald-500 flex items-center justify-center shadow-lg shadow-emerald-500/30">
            <span className="text-slate-950 font-bold text-lg">🛡️</span>
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-white">AGENT COMPLIANCE</h1>
            <p className="text-xs text-slate-400 font-medium">ISO 27001 Auditoria de Servidores</p>
          </div>
        </div>
        
        <div className="flex items-center space-x-4">
          <button 
            onClick={handleExportPDF}
            className="flex items-center space-x-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 px-4 py-2 rounded-lg font-semibold text-sm transition-all duration-200 shadow-lg shadow-emerald-500/20 active:scale-95"
          >
            <span>📄</span>
            <span>Relatório ISO 27001</span>
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="max-w-7xl mx-auto px-6 py-8 space-y-8">
        
        {/* Stat Cards */}
        <section className="grid grid-cols-1 md:grid-cols-4 gap-6">
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 shadow-sm flex items-center space-x-4">
            <div className="p-3 bg-blue-500/10 rounded-lg text-blue-400 text-2xl">🖥️</div>
            <div>
              <p className="text-sm font-medium text-slate-400">Servidores</p>
              <h3 className="text-2xl font-bold text-white mt-1">{agents.length}</h3>
            </div>
          </div>
          
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 shadow-sm flex items-center space-x-4">
            <div className="p-3 bg-emerald-500/10 rounded-lg text-emerald-400 text-2xl">🟢</div>
            <div>
              <p className="text-sm font-medium text-slate-400">Servidores Online</p>
              <h3 className="text-2xl font-bold text-white mt-1">
                {onlineAgentsCount} <span className="text-xs text-slate-500">/ {agents.length}</span>
              </h3>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 shadow-sm flex items-center space-x-4">
            <div className="p-3 bg-purple-500/10 rounded-lg text-purple-400 text-2xl">📈</div>
            <div>
              <p className="text-sm font-medium text-slate-400">Conformidade Geral</p>
              <h3 className="text-2xl font-bold text-white mt-1">{complianceRate}%</h3>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 shadow-sm flex items-center space-x-4">
            <div className={`p-3 rounded-lg text-2xl ${openAlertsCount > 0 ? 'bg-red-500/10 text-red-400 animate-pulse' : 'bg-slate-800 text-slate-500'}`}>
              🚨
            </div>
            <div>
              <p className="text-sm font-medium text-slate-400">Alertas Críticos</p>
              <h3 className={`text-2xl font-bold mt-1 ${openAlertsCount > 0 ? 'text-red-400' : 'text-white'}`}>
                {openAlertsCount}
              </h3>
            </div>
          </div>
        </section>

        {/* Server Grid */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-white tracking-tight">Status por Servidor</h2>
            <div className="flex items-center space-x-3">
              <input 
                type="text" 
                placeholder="Filtrar por host..."
                value={searchHost}
                onChange={(e) => setSearchHost(e.target.value)}
                className="bg-slate-900 border border-slate-800 rounded-lg text-sm px-3 py-1.5 focus:outline-none focus:border-emerald-500 text-slate-100 w-48 transition-all"
              />
            </div>
          </div>

          {agents.length === 0 ? (
            <div className="bg-slate-900 border border-dashed border-slate-800 rounded-xl p-12 text-center">
              <div className="text-4xl mb-4">🖥️</div>
              <h3 className="text-base font-semibold text-white">Nenhum Servidor Registrado</h3>
              <p className="text-sm text-slate-400 mt-2 max-w-md mx-auto">
                Para começar, instale o agente nos seus servidores Windows rodando o instalador no PowerShell:
              </p>
              <code className="block bg-slate-950 border border-slate-800 rounded px-4 py-2 mt-4 text-xs font-mono text-emerald-400 select-all max-w-lg mx-auto text-left">
                powershell.exe -ExecutionPolicy Bypass -File .\install.ps1 -ApiUrl "http://SUA-API/api/agent/collect" -ApiKey "SUA-CHAVE"
              </code>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {agents
                .filter((a) => a.hostname.toLowerCase().includes(searchHost.toLowerCase()))
                .map((agent) => {
                  const isOnline = isAgentOnline(agent.last_seen_at);
                  const agentMetric = metrics.find((m) => m.agent_id === agent.id);
                  const agentAlerts = alerts.filter((al) => al.agent_id === agent.id && !al.resolved);

                  return (
                    <div key={agent.id} className="bg-slate-900 border border-slate-800 rounded-xl p-6 hover:border-slate-700 transition-all duration-200 flex flex-col justify-between shadow-sm relative group overflow-hidden">
                      <div className="absolute top-0 left-0 w-1.5 h-full bg-slate-800 group-hover:bg-slate-700">
                        {agentMetric?.overall_status === 'FAIL' && <div className="h-full bg-red-500"></div>}
                        {agentMetric?.overall_status === 'WARN' && <div className="h-full bg-amber-500"></div>}
                        {agentMetric?.overall_status === 'PASS' && <div className="h-full bg-emerald-500"></div>}
                      </div>

                      <div className="space-y-4 pl-2">
                        {/* Host info */}
                        <div className="flex items-start justify-between">
                          <div>
                            <h4 className="font-bold text-white text-base tracking-tight">{agent.hostname}</h4>
                            <p className="text-xs text-slate-400 font-mono mt-0.5">{agent.ip_address}</p>
                          </div>
                          
                          <span className={`inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${isOnline ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400'}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${isOnline ? 'bg-emerald-400 animate-ping' : 'bg-red-400'}`}></span>
                            <span>{isOnline ? 'Online' : 'Offline'}</span>
                          </span>
                        </div>

                        {/* OS Info */}
                        <div className="text-xs text-slate-400 truncate">
                          <strong>SO:</strong> {agent.os_version}
                        </div>

                        {/* Individual Checks Indicators */}
                        <div className="border-t border-slate-800/80 pt-3">
                          <p className="text-xs font-semibold text-slate-400 mb-2 uppercase tracking-wider">Verificações ISO 27001</p>
                          <div className="grid grid-cols-5 gap-2">
                            {[
                              { label: 'A.9.2.1', status: agentMetric?.a921_status, name: 'Usuários' },
                              { label: 'A.12.6.1', status: agentMetric?.a1261_status, name: 'Updates' },
                              { label: 'A.12.2.1', status: agentMetric?.a1221_status, name: 'Defender' },
                              { label: 'A.16.1.7', status: agentMetric?.a1617_status, name: 'Logs' },
                              { label: 'A.17.1.1', status: agentMetric?.a1711_status, name: 'Backup' },
                            ].map((check) => {
                              let dotColor = 'bg-slate-800 text-slate-500';
                              if (check.status === 'PASS') dotColor = 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/20';
                              if (check.status === 'WARN') dotColor = 'bg-amber-500/20 text-amber-400 border border-amber-500/20';
                              if (check.status === 'FAIL') dotColor = 'bg-red-500/20 text-red-400 border border-red-500/20';
                              
                              return (
                                <div 
                                  key={check.label}
                                  title={`${check.label} (${check.name}): ${check.status || 'Sem Dados'}`}
                                  className={`flex flex-col items-center justify-center p-1.5 rounded-md text-[10px] font-bold ${dotColor} cursor-default`}
                                >
                                  <span>{check.label.substring(2)}</span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* Summary alerts */}
                      <div className="pl-2 border-t border-slate-800/80 mt-4 pt-3 flex items-center justify-between text-xs text-slate-400">
                        <span>Visto por último: {new Date(agent.last_seen_at).toLocaleTimeString()}</span>
                        {agentAlerts.length > 0 && (
                          <span className="text-red-400 font-semibold animate-pulse">
                            ⚠️ {agentAlerts.length} Alerta(s)
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </section>

        {/* Filters and compliance audit log */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          
          {/* Compliance Audit Table */}
          <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-white">Relatório de Conformidade</h3>
                <p className="text-xs text-slate-400">Lista detalhada por verificação e agente</p>
              </div>
              <div className="flex space-x-2">
                {['ALL', 'PASS', 'WARN', 'FAIL'].map((st) => (
                  <button
                    key={st}
                    onClick={() => setFilterStatus(st)}
                    className={`px-3 py-1 rounded-md text-xs font-semibold border transition-all ${
                      filterStatus === st 
                        ? 'bg-emerald-500 text-slate-950 border-emerald-500' 
                        : 'border-slate-800 text-slate-400 bg-slate-950 hover:bg-slate-800'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left text-slate-300">
                <thead className="text-xs text-slate-400 uppercase bg-slate-950 border-b border-slate-800 font-mono">
                  <tr>
                    <th scope="col" className="px-4 py-3">Servidor</th>
                    <th scope="col" className="px-4 py-3">Norma</th>
                    <th scope="col" className="px-4 py-3">Status</th>
                    <th scope="col" className="px-4 py-3">Evidências / Detalhes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {metrics.flatMap((m) => {
                    const agent = agents.find((a) => a.id === m.agent_id);
                    if (!agent) return [];

                    const checks = [
                      { code: 'A.9.2.1', status: m.a921_status, details: m.a921_details, name: 'Usuários locais' },
                      { code: 'A.12.6.1', status: m.a1261_status, details: m.a1261_details, name: 'Updates pendentes' },
                      { code: 'A.12.2.1', status: m.a1221_status, details: m.a1221_details, name: 'Defender ativo' },
                      { code: 'A.16.1.7', status: m.a1617_status, details: m.a1617_details, name: 'Eventos críticos' },
                      { code: 'A.17.1.1', status: m.a1711_status, details: m.a1711_details, name: 'Backup' },
                    ];

                    return checks
                      .filter((c) => filterStatus === 'ALL' || c.status === filterStatus)
                      .map((c, idx) => {
                        let badgeColor = 'bg-emerald-500/10 text-emerald-400';
                        if (c.status === 'WARN') badgeColor = 'bg-amber-500/10 text-amber-400';
                        if (c.status === 'FAIL') badgeColor = 'bg-red-500/10 text-red-400';

                        // Format evidence summary
                        let evidence = 'Conformidade validada';
                        if (c.status !== 'PASS') {
                          if (c.code === 'A.9.2.1') {
                            evidence = `Contas inativas: ${Array.isArray(c.details) ? c.details.map((u: any) => u.Username).join(', ') : 'N/A'}`;
                          } else if (c.code === 'A.12.6.1') {
                            evidence = `Último update: ${c.details?.last_successful_update || 'N/A'}, Pendentes: ${c.details?.pending_count || 0}`;
                          } else if (c.code === 'A.12.2.1') {
                            evidence = `Scan Quick: ${c.details?.quick_scan_age_days}d, Defender: ${c.details?.antivirus_enabled ? 'ON' : 'OFF'}`;
                          } else if (c.code === 'A.16.1.7') {
                            evidence = `Falha Login: ${c.details?.counts?.['4625']}, Criação Conta: ${c.details?.counts?.['4720']}`;
                          } else if (c.code === 'A.17.1.1') {
                            evidence = `Erro: ${c.details?.error || 'Backup antigo ou com erro'}`;
                          }
                        } else {
                          if (c.code === 'A.17.1.1') {
                            evidence = `Backup ok em: ${c.details?.last_backup ? new Date(c.details.last_backup).toLocaleString() : 'N/A'}`;
                          }
                        }

                        return (
                          <tr key={`${m.id}-${c.code}`} className="hover:bg-slate-900/30">
                            <td className="px-4 py-3.5 font-semibold text-white">{agent.hostname}</td>
                            <td className="px-4 py-3.5">
                              <span className="font-mono font-bold text-slate-300 block text-xs">{c.code}</span>
                              <span className="text-xs text-slate-400 block">{c.name}</span>
                            </td>
                            <td className="px-4 py-3.5">
                              <span className={`inline-flex px-2 py-0.5 rounded text-xs font-bold ${badgeColor}`}>
                                {c.status}
                              </span>
                            </td>
                            <td className="px-4 py-3.5 text-xs text-slate-400 max-w-xs truncate" title={evidence}>
                              {evidence}
                            </td>
                          </tr>
                        );
                      });
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Timeline of events / Alerts */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
            <div>
              <h3 className="text-base font-bold text-white">Timeline de Alertas</h3>
              <p className="text-xs text-slate-400">Incidentes e atividades recentes</p>
            </div>

            <div className="space-y-4 max-h-[400px] overflow-y-auto pr-1">
              {alerts.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-8">Nenhum evento registrado.</p>
              ) : (
                alerts.slice(0, 15).map((alert) => {
                  const agent = agents.find((a) => a.id === alert.agent_id);
                  let iconColor = 'bg-amber-500/10 text-amber-400';
                  if (alert.severity === 'CRITICAL') iconColor = 'bg-red-500/10 text-red-400 animate-pulse';
                  if (alert.resolved) iconColor = 'bg-emerald-500/10 text-emerald-400';

                  return (
                    <div key={alert.id} className={`flex items-start space-x-3 p-3 rounded-lg border text-xs leading-relaxed ${alert.resolved ? 'bg-slate-900/50 border-slate-800/50 opacity-70' : 'bg-slate-950 border-slate-800'}`}>
                      <div className={`p-2 rounded ${iconColor} font-bold text-sm shrink-0`}>
                        {alert.resolved ? '✓' : '!'}
                      </div>
                      
                      <div className="space-y-1 flex-1">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-200">{agent?.hostname || 'Unknown'}</span>
                          <span className="text-[10px] text-slate-500 font-mono">
                            {new Date(alert.created_at).toLocaleTimeString()}
                          </span>
                        </div>
                        <p className="text-slate-300 font-medium">
                          [{alert.check_code}] {alert.message}
                        </p>
                        
                        {alert.glpi_ticket_id && (
                          <div className="text-[10px] text-emerald-400 font-semibold bg-emerald-500/5 inline-block px-1.5 py-0.5 rounded border border-emerald-500/10">
                            Ticket GLPI: #{alert.glpi_ticket_id}
                          </div>
                        )}

                        {alert.resolved ? (
                          <div className="text-[10px] text-emerald-400 font-medium mt-1">
                            Resolvido em {new Date(alert.resolved_at!).toLocaleString()}
                          </div>
                        ) : (
                          <div className="text-[10px] text-red-400 font-medium mt-1">
                            Status: Pendente de Correção
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

        </section>
      </main>
    </div>
  );
}
