// Configuração lida das variáveis de ambiente (veja .env.example).

function bool(v, padrao) {
  if (v === undefined || v === '') return padrao
  return ['1', 'true', 'sim', 'yes'].includes(String(v).toLowerCase())
}

function int(v, padrao) {
  const n = Number.parseInt(v, 10)
  return Number.isFinite(n) ? n : padrao
}

export function lerConfig(env = process.env) {
  const producao = env.NODE_ENV === 'production'
  const config = {
    producao,
    porta: int(env.PORTA, 3000),
    host: env.HOST || '0.0.0.0',
    databaseUrl: env.DATABASE_URL,
    // Cookies só trafegam em HTTPS. Desligue apenas para testes em rede local sem TLS.
    cookieSeguro: bool(env.COOKIE_SEGURO, producao),
    // Número de proxies reversos à frente da aplicação (Caddy/Nginx = 1).
    proxiesConfiaveis: int(env.PROXIES_CONFIAVEIS, 1),
    sessaoHoras: int(env.SESSAO_HORAS, 12),
    limiteEnviosPorHora: int(env.LIMITE_ENVIOS_POR_HORA, 30),
    // Proteção do formulário contra inundação
    limiteEnviosGlobalHora: int(env.LIMITE_ENVIOS_GLOBAL_HORA, 300),   // somando todos os IPs
    limiteEnviosPorContatoDia: int(env.LIMITE_ENVIOS_POR_CONTATO_DIA, 3), // mesmo telefone ou e-mail
    // CAPTCHA opcional (Cloudflare Turnstile): ativo só com as duas chaves
    captcha: env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET ? {
      siteKey: env.TURNSTILE_SITE_KEY,
      secret: env.TURNSTILE_SECRET,
      verificarUrl: env.TURNSTILE_VERIFICAR_URL || 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    } : null,
    limiteLoginPorMinuto: int(env.LIMITE_LOGIN_POR_MINUTO, 10),
    // Bloqueio por conta: N erros em 15 min bloqueiam aquele e-mail por 15 min (qualquer IP)
    protecaoLogin: { maxFalhas: int(env.LOGIN_MAX_FALHAS_CONTA, 8), janelaMin: 15, bloqueioMin: int(env.LOGIN_BLOQUEIO_MINUTOS, 15), simultaneas: 2, fila: 20 },
    viaCepUrl: env.VIACEP_URL || 'https://viacep.com.br/ws',
    pastaSite: env.PASTA_SITE || new URL('../dist', import.meta.url).pathname,
    // Endereço público do site (ex.: https://prefichas.seuacampamento.com.br), usado na
    // prévia de links (WhatsApp). Nunca é deduzido do cabeçalho da requisição.
    // Login com a Microsoft: quem habilita e informa os IDs/segredo é o painel central da VM (grava no .env deste acampamento)
    microsoft: {
      habilitado: /^(1|true|sim)$/i.test(env.MICROSOFT_HABILITADO ?? ''),
      tenantId: (env.MICROSOFT_TENANT_ID || '').trim() || null,
      clientId: (env.MICROSOFT_CLIENT_ID || '').trim() || null,
      segredo: env.MICROSOFT_CLIENT_SECRET || null,
    },
    urlPublica: (env.URL_PUBLICA || '').replace(/\/+$/, '') || null,
    // Primeira inicialização: nome do acampamento escolhido na instalação (e, opcional,
    // um arquivo de marca completo). Depois disso, tudo é ajustado pelo painel.
    // Contas dos participantes: a página inicial pede login; a inscrição exige conta.
    // Domínio base da publicação pela Cloudflare (NOME.dominioBase)
    dominioBase: env.DOMINIO_BASE || 'movimentocampista.com.br',
    // Integração com o Quadrante: ligada por acampamento no painel central (Instâncias → Quadrante)
    integracaoQuadrante: bool(env.INTEGRACAO_QUADRANTE, false),
    // WhatsApp do acampamento (Evolution API na VM): ligado pelo painel central, que grava aqui a instância e a chave
    // DESTE acampamento (a chave só abre a instância dele; a chave-mestra fica só no painel central)
    whatsapp: (env.WHATSAPP_URL && env.WHATSAPP_INSTANCIA && env.WHATSAPP_TOKEN) ? {
      url: env.WHATSAPP_URL.replace(/\/+$/, ''), instancia: env.WHATSAPP_INSTANCIA, token: env.WHATSAPP_TOKEN,
    } : null,
    contaObrigatoria: bool(env.CONTA_OBRIGATORIA, true),
    // Envio de e-mails (recuperação de senha). Sem SMTP_HOST, a recuperação por e-mail fica desligada.
    smtp: env.SMTP_HOST ? {
      host: env.SMTP_HOST,
      porta: int(env.SMTP_PORTA, 587),
      seguro: bool(env.SMTP_SEGURO, int(env.SMTP_PORTA, 587) === 465),
      usuario: env.SMTP_USUARIO || '',
      senha: env.SMTP_SENHA || '',
      remetente: env.SMTP_REMETENTE || env.SMTP_USUARIO || '',
    } : null,
    nomeInicial: (env.NOME_ACAMPAMENTO || '').trim() || null,
    marcaInicial: env.MARCA_INICIAL || null,
    // Aviso de atualização: compara a versão instalada com o GitHub
    atualizacao: {
      ativo: bool(env.ATUALIZACAO_VERIFICAR, true),
      repo: env.ATUALIZACAO_REPO || 'ecruz-acamps/pre-fichas_acampamento',
      branch: env.ATUALIZACAO_BRANCH || 'main',
      token: env.ATUALIZACAO_TOKEN || null, // só se o repositório for privado
      apiUrl: env.ATUALIZACAO_API_URL || 'https://api.github.com',
      horas: int(env.ATUALIZACAO_INTERVALO_HORAS, 6),
      // Pasta da instalação no servidor (Docker: vem do .env; sem Docker: a pasta do próprio sistema)
      pasta: env.PASTA_INSTALACAO || (new URL('..', import.meta.url).pathname.replace(/\/$/, '') === '/app'
        ? null : new URL('..', import.meta.url).pathname.replace(/\/$/, '')),
      docker: new URL('..', import.meta.url).pathname.replace(/\/$/, '') === '/app',
      // Pasta de comunicação com o atualizador do servidor (botão "Atualizar agora")
      pastaControle: env.ATUALIZACAO_PASTA_CONTROLE || new URL('../atualizacao', import.meta.url).pathname,
    },
    logNivel: env.LOG_NIVEL || (producao ? 'info' : 'debug'),
  }
  if (!config.databaseUrl) {
    throw new Error('Defina a variável DATABASE_URL (ex.: postgres://usuario:senha@localhost:5432/prefichas)')
  }
  return config
}
