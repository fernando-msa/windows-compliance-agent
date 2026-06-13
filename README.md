# Agente de Coleta de Métricas e Conformidade ISO 27001 para Servidores Windows

Este projeto consiste em um sistema de auditoria e conformidade automatizado para servidores Windows baseado nas diretrizes da norma ISO/IEC 27001. A solução é composta por:

1. **Agente Windows**: Um script PowerShell hardened que executa verificações de conformidade locais e envia os resultados via API REST, com suporte a cache offline e tentativas de reenvio automáticas em caso de perda de conexão.
2. **Backend (Next.js)**: API desenvolvida com rotas protegidas (JWT ou Chave de API) que processa dados dos agentes, atualiza o status no banco de dados e gera alertas.
3. **Integração GLPI**: Módulo de abertura automática de chamados de incidentes integrado com o GLPI via REST API.
4. **Dashboard Frontend**: Painel visual dinâmico com TailwindCSS integrado em tempo real com o banco de dados e exportação de relatórios em PDF específicos para auditorias.
5. **Supabase (Banco de Dados)**: Estrutura relacional para armazenamento seguro de servidores, métricas de conformidade e alertas.

---

## 🛠️ Requisitos de Ambiente

- **Servidores Monitorados**: Windows Server (ou Windows 10/11) com PowerShell 5.1+.
- **Servidor Web**: Node.js 18+ (para Next.js) e Docker (opcional).
- **Banco de Dados**: Instância Supabase (nuvem ou local).
- **Gestão de Chamados**: GLPI (opcional, para abertura de chamados).

---

## 🚀 Guia de Instalação Passo a Passo

### Passo 1: Configuração do Banco de Dados (Supabase)

1. Acesse o console do seu projeto no Supabase.
2. Navegue até o **SQL Editor**.
3. Crie uma nova query e cole o conteúdo do arquivo [`supabase/schema.sql`](file:///c:/Users/admin/windows-compliance-agent/supabase/schema.sql).
4. Execute o script. Ele criará as tabelas `agents`, `compliance_metrics`, `alerts`, criará a view `agent_status_view` para monitorar servidores online/offline, e definirá as políticas de segurança de linha (RLS).

### Passo 2: Configuração do Backend e Frontend

1. Crie os arquivos `.env` na raiz dos projetos com as seguintes variáveis de ambiente:

```env
# Supabase - Chaves de Conexão
NEXT_PUBLIC_SUPABASE_URL=https://seu-projeto-supabase.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=sua-anon-key-aqui
SUPABASE_SERVICE_ROLE_KEY=sua-service-role-key-aqui

# Autenticação da API do Agente
API_JWT_SECRET=sua-chave-secreta-jwt-ou-api-key-aqui

# Integração GLPI (Opcional - deixe em branco para rodar em modo Mock)
GLPI_URL=https://seu-glpi.com
GLPI_APP_TOKEN=seu-app-token-glpi
GLPI_USER_TOKEN=seu-user-token-glpi
```

2. Inicialize a aplicação localmente utilizando o Docker Compose:
```bash
docker-compose up -d
```
*Ou execute manualmente com `npm install` e `npm run dev` nos respectivos diretórios.*

---

### Passo 3: Instalação do Agente nos Servidores Windows

O agente deve ser configurado para rodar sob a conta do sistema (`SYSTEM`) para que tenha as permissões necessárias para acessar logs de segurança e status do Windows Update/Defender.

1. Copie a pasta [`windows-agent`](file:///c:/Users/admin/windows-compliance-agent/windows-agent) para o servidor Windows de destino.
2. Abra o PowerShell como **Administrador**.
3. Execute o script de instalação passando a URL da sua API e a chave de autenticação configurada em `API_JWT_SECRET`:
```powershell
Set-ExecutionPolicy Bypass -Scope Process -Force
.\install.ps1 -ApiUrl "http://seu-servidor-backend:3000/api/agent/collect" -ApiKey "sua-chave-secreta-jwt-ou-api-key-aqui" -IntervalMinutes 5
```

O instalador irá:
- Criar a pasta segura em `C:\ProgramData\WindowsComplianceAgent`.
- Configurar permissões de NTFS restritas (Apenas `SYSTEM` e `Administradores` possuem acesso).
- Copiar o script principal do agente.
- Registrar uma **Tarefa Agendada (Scheduled Task)** para rodar a cada 5 minutos.
- Executar um teste de conectividade inicial para validar o envio de dados.

---

## 📊 Métricas de Conformidade ISO 27001 Coletadas

* **A.9.2.1 (Controle de Acesso)**: Verifica se existem usuários locais ativados que não realizaram logon no servidor nos últimos 90 dias.
* **A.12.6.1 (Updates)**: Consulta o Agente do Windows Update para verificar se há patches de segurança pendentes há mais de 30 dias.
* **A.12.2.1 (Antivírus)**: Valida se o Windows Defender Antivirus está ativo e se a última varredura rápida ou completa foi realizada nos últimos 7 dias.
* **A.16.1.7 (Eventos de Segurança)**: Varre o log de eventos do Windows buscando IDs críticos nas últimas 24 horas (ex: 4625 - falha de login, 4720 - usuário criado).
* **A.17.1.1 (Backup)**: Lê um arquivo JSON local gerado por seu sistema de backup (padrão: `C:\ProgramData\WindowsComplianceAgent\backup_status.json`) para verificar o sucesso e a frequência do backup.

---

## ➕ Como Adicionar Novos Checks

Caso queira adicionar um novo requisito de conformidade à auditoria (ex: política de senhas ou firewall):

1. **Atualizar o Script do Agente** ([`agent.ps1`](file:///c:/Users/admin/windows-compliance-agent/windows-agent/agent.ps1)):
   - Crie uma função para o check (ex: `Get-FirewallStatus`).
   - Adicione o resultado à variável `$payload.metrics`.
2. **Atualizar o Banco de Dados** ([`schema.sql`](file:///c:/Users/admin/windows-compliance-agent/supabase/schema.sql)):
   - Adicione colunas na tabela `compliance_metrics` para o status (ex: `axxx_status`) e detalhes (ex: `axxx_details`).
3. **Atualizar a API Backend** ([`collect/route.ts`](file:///c:/Users/admin/windows-compliance-agent/backend/app/api/agent/collect/route.ts)):
   - Insira os novos dados coletados do payload na consulta SQL.
   - Adicione alertas personalizados no loop de checks de status.
4. **Atualizar o Dashboard** ([`page.tsx`](file:///c:/Users/admin/windows-compliance-agent/frontend/app/dashboard/compliance/page.tsx)):
   - Adicione a visualização no grid de servidores e na tabela de conformidade.

---

## 🛠️ Solução de Problemas (Troubleshooting)

### O Agente não está enviando dados para a API
- Verifique os logs locais em `C:\ProgramData\WindowsComplianceAgent\agent.log`.
- Teste a conectividade com o backend usando o comando:
  ```powershell
  Invoke-RestMethod -Uri "http://seu-servidor-backend:3000/api/agent/collect" -Method Post -Body "{}" -Headers @{"X-API-Key"="sua-chave"}
  ```
- O agente salvará os payloads localmente em `C:\ProgramData\WindowsComplianceAgent\cache` caso a API esteja fora do ar e tentará reenviar automaticamente assim que a conexão for reestabelecida.

### O GLPI não está gerando chamados
- Se as variáveis `GLPI_URL`, `GLPI_APP_TOKEN` ou `GLPI_USER_TOKEN` não estiverem configuradas, o sistema roda em modo **Mock** imprimindo o chamado gerado no console do servidor.
- Verifique se a API REST do GLPI está ativada nas configurações gerais do seu GLPI.
- Certifique-se de que a conta de usuário associada ao `GLPI_USER_TOKEN` tem permissão de criação de chamados no perfil adequado.
