import React, { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useData } from '../context/DataContext.jsx'
import { applyLotesVersioned, getAllStrategyNames, getConfigVersions, opSortKey, parseRobots } from '../lib/publico.js'

/**
 * ResultadoDoMesPage.jsx — rota /resultado-do-mes
 *
 * Resultado dos robôs, dia a dia, lido direto do painel (URL_PAINEL), que recebe
 * as operações a cada minuto. Se o painel não responder, a página usa a última
 * cópia publicada (mentorados-ops.json e mentorados-portfolios.json, a mesma da
 * página Resultados, que vem do My Dash).
 *
 *   - Cada operação é de 1 contrato; com um portfólio escolhido, entra com os
 *     lotes da configuração que valia na data dela.
 *   - "Todos os robôs" = só os robôs que estavam em algum portfólio do seletor na
 *     data da operação. Robô fora dos portfólios não aparece.
 *   - Pontos = financeiro ÷ valor do ponto (tabela VALOR_PONTO).
 *   - Não lê mais a planilha Google de resultados.
 */

// Link de assinatura individual de cada robô: aba de uma planilha publicada como CSV (opcional).
// Formato:  codigo do robo | link | nome (opcional)
//   WIN_03 | https://nelogica.com.br/... | Nome comercial
// Robô sem link fica opaco na tabela, com "em breve" no lugar do botão.
const CSV_LINKS_PUBLICADO = '' // vazio = nenhum link, sem consulta à planilha

const FONTES_LINKS = [
  CSV_LINKS_PUBLICADO,
].filter(Boolean)

// Assinatura dos robôs (mesmo checkout usado na página da Copa)
const LINK_ASSINATURA = 'https://payfast.greenn.com.br/gs8wdp6'
const WHATSAPP = 'https://wa.me/5553999010262?text=' + encodeURIComponent(
  'Olá Frantiesco! Vi o resultado dos robôs no site e quero saber mais sobre a assinatura.'
)

// Ativo deduzido do prefixo do nome do robô
const ATIVO_POR_PREFIXO = {
  WIN: 'WINFUT', WDO: 'WDOFUT', BIT: 'BITFUT', WSP: 'WSPFUT',
}

// Quanto vale 1 ponto do ativo, por contrato (especificação do contrato na B3).
// WINFUT e WDOFUT conferidos contra o histórico real do Frantiesco.
// Para mostrar pontos de um ativo novo, basta acrescentar a linha aqui.
const VALOR_PONTO = {
  WINFUT: 0.20,
  WDOFUT: 10.00,
}

function ativoDoRobo(nome) {
  const pref = String(nome || '').split('_')[0].toUpperCase()
  return ATIVO_POR_PREFIXO[pref] || ''
}

// Nome comercial de cada robô (a aba de links, se trouxer nome, manda mais)
const NOMES = {
  WIN_02: 'TREND FOLLOW', WIN_06: 'ØDGER', WIN_07: 'ODIN', WIN_10: 'WULFGAR', WIN_16: 'VIPER / KAMIKAZE',
  WIN_22: 'IRONFLOW / WAVETREND', WIN_25: 'GT6', WIN_27: 'THORHAMMER', WIN_36: 'HUNTER / SIGURD',
  WIN_38: 'AVENGER', WIN_39: 'FENRIR', WIN_41: 'STIKADINHO', WIN_71: 'ASG_VALKYRIE', WIN_85: 'BJORN',
  WIN_83: 'ROMP', WDO_34: 'THOR',
}
const MESES_NA_TELA = 6

const URL_PAINEL = 'https://painel.tradequantlab.com.br/api/site/resultado-do-mes'
const ATUALIZAR_MS = 60000

// Resposta do painel no mesmo formato dos arquivos publicados
function lerPainel(r) {
  if (!r?.portfolios?.length || !r?.dias?.length) throw new Error('resposta vazia')
  const versoes = {}
  r.portfolios.forEach(p => {
    versoes[p.id] = JSON.stringify(p.versoes.map(v => ({ valid_from: v.desde.replace(/-/g, '') || null, robots_json: JSON.stringify(v.robos) })))
  })
  return { versoes, ops: r.dias.map(([ativo, dia, res_op]) => ({ ativo, abertura: dia.split('-').reverse().join('/'), res_op })) }
}

const s = {
  accent: '#00E0B8',
  dark: '#060809',
  surface: '#0f1520',
  card: '#131b28',
  border: 'rgba(255,255,255,0.07)',
  text: '#F4F7FA',
  muted: '#8A93A0',
  warning: '#f5a623',
  pos: '#34d47e',
  neg: '#f06060',
}

const MESES_LONGO = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho',
  'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
const DIAS_SEMANA = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']

// ── CSV ──────────────────────────────────────────────────────────────────────

function parseCSV(text) {
  const rows = []
  let row = [], field = '', inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++ }
        else inQuotes = false
      } else field += c
    } else if (c === '"') inQuotes = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = '' }
    else if (c !== '\r') field += c
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows.filter(r => r.some(c => String(c).trim() !== ''))
}

const semAcento = (v) => String(v == null ? '' : v).toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '')

// Agrupa as operações por robô e por dia
function montarDados(ops) {
  const porRobo = new Map()
  const datas = new Set()
  ops.forEach(o => {
    const k = opSortKey(o.abertura)
    if (k.length !== 8) return
    const chaveDia = `${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6, 8)}`
    datas.add(chaveDia)
    if (!porRobo.has(o.ativo)) {
      const ativo = ativoDoRobo(o.ativo)
      porRobo.set(o.ativo, { nome: o.ativo, apelido: NOMES[o.ativo] || '', ativo, lotes: 1, valorPonto: VALOR_PONTO[ativo] ?? null, dias: {} })
    }
    const r = porRobo.get(o.ativo)
    const d = r.dias[chaveDia] || (r.dias[chaveDia] = { financeiro: 0, pontos: r.valorPonto ? 0 : null })
    d.financeiro += o.res_op || 0
    if (r.valorPonto) d.pontos += (o.res_1 ?? o.res_op ?? 0) / r.valorPonto
  })
  const diasPorMes = {}
  ;[...datas].sort().forEach(chaveDia => {
    const m = chaveDia.slice(0, 7)
    ;(diasPorMes[m] || (diasPorMes[m] = [])).push({ dia: +chaveDia.slice(8), chaveMes: m, chaveDia })
  })
  return { robos: [...porRobo.values()], diasPorMes, meses: Object.keys(diasPorMes).sort().slice(-MESES_NA_TELA),
    ultimoDia: [...datas].sort().pop() || null }
}

function lerLinks(texto) {
  const rows = parseCSV(texto)
  const mapa = {}
  rows.forEach(r => {
    const codigo = String(r[0] || '').trim()
    if (!codigo) return
    // pula uma eventual linha de cabeçalho
    const c = semAcento(codigo)
    if (c === 'robo' || c === 'algoritmo' || c === 'codigo' || c === 'estrategia') return
    const link = String(r[1] || '').trim()
    const nome = String(r[2] || '').trim()
    mapa[codigo.toUpperCase()] = {
      link: /^https?:\/\//i.test(link) ? link : '',
      nome,
    }
  })
  return mapa
}

// ── Formatação ───────────────────────────────────────────────────────────────

const sinal = (n) => n > 0 ? '+' : n < 0 ? '-' : ''
const fmtRS = (n) => n == null ? '—' : sinal(n) + 'R$ ' +
  Math.abs(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtRSc = (n) => n == null ? '—' : sinal(n) + 'R$ ' +
  Math.abs(n).toLocaleString('pt-BR', { maximumFractionDigits: 0 })
const fmtPT = (n) => n == null ? '—' : sinal(n) +
  Math.abs(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' pts'

const rotuloMes = (k) => {
  if (!k) return ''
  const [a, m] = k.split('-')
  return `${MESES_LONGO[+m - 1]} de ${a}`
}
const rotuloDia = (k) => {
  if (!k) return ''
  const [a, m, d] = k.split('-')
  return `${d}/${m}/${a}`
}

// ── Portfólio do cliente ─────────────────────────────────────────────────────
// Os portfólios vêm do mesmo JSON da página Resultados. Mostramos só os tipos
// públicos; o cliente escolhe o dele e a página passa a somar apenas os robôs
// daquele portfólio, com os lotes da configuração atual.
const LOGOS_PORTFOLIO = ['6015', 'nelogica']
const ROTULO_LOGO = { '6015': 'Mentoria Método 6015', nelogica: 'Nelogica' }

function robosAtuais(portfolio) {
  const cv = getConfigVersions(portfolio).slice()
    .sort((a, b) => String(b.valid_from || '').localeCompare(String(a.valid_from || '')))
  return parseRobots(cv[0]?.robots_json)
}

// ── Página ───────────────────────────────────────────────────────────────────

export default function ResultadoDoMesPage() {
  const navigate = useNavigate()
  const [links, setLinks] = useState(null)
  const [mesSel, setMesSel] = useState(null)
  const [diaSel, setDiaSel] = useState(null)
  const [unidade, setUnidade] = useState('financeiro') // 'financeiro' | 'pontos'

  // portfólio escolhido pelo cliente (compartilhável: /resultado-do-mes?portfolio=ID)
  const { mentPortfolios, mentOps: opsPublicadas, loading } = useData()
  const [painel, setPainel] = useState(null)
  const [tentouPainel, setTentouPainel] = useState(false)
  useEffect(() => {
    let vivo = true
    const buscar = async () => {
      if (document.hidden) return
      try {
        const r = await fetch(URL_PAINEL, { signal: AbortSignal.timeout(8000) })
        if (!r.ok) throw new Error('HTTP ' + r.status)
        const d = lerPainel(await r.json())
        if (vivo) setPainel(d)
      } catch { /* fica com o que já está na tela */ }
      if (vivo) setTentouPainel(true)
    }
    buscar()
    const t = setInterval(buscar, ATUALIZAR_MS)
    document.addEventListener('visibilitychange', buscar)
    return () => { vivo = false; clearInterval(t); document.removeEventListener('visibilitychange', buscar) }
  }, [])
  const mentOps = painel ? painel.ops : (tentouPainel ? opsPublicadas : null)
  const [params, setParams] = useSearchParams()
  const [portId, setPortId] = useState(() => Number(params.get('portfolio')) || null)
  const escolherPortfolio = (id) => {
    setPortId(id); setDiaSel(null)
    setParams(id ? { portfolio: String(id) } : {}, { replace: true })
  }
  const portfolios = useMemo(() => (mentPortfolios || [])
    .filter(p => LOGOS_PORTFOLIO.includes(p.logo))
    .map(p => (painel?.versoes[p.id] ? { ...p, config_versions: painel.versoes[p.id] } : p))
    .sort((a, b) => LOGOS_PORTFOLIO.indexOf(a.logo) - LOGOS_PORTFOLIO.indexOf(b.logo) || a.name.trim().localeCompare(b.name.trim(), 'pt-BR', { numeric: true })),
    [mentPortfolios, painel])
  const portfolio = portfolios.find(p => p.id === portId) || null

  // só entra a operação de robô que estava em algum portfólio desta página na data dela, 1 contrato cada
  const dados = useMemo(() => {
    const configs = portfolios.map(p => getConfigVersions(p).map(v => ({ desde: String(v.valid_from || ''), robos: new Set(parseRobots(v.robots_json).map(r => r.name)) }))
      .sort((a, b) => b.desde.localeCompare(a.desde)))
    const noPortfolio = (o) => { const k = opSortKey(o.abertura); return configs.some(cv => cv.find(v => v.desde <= k)?.robos.has(o.ativo)) }
    const d = montarDados((mentOps || []).filter(noPortfolio))
    return d.robos.length ? d : null
  }, [mentOps, portfolios])
  const erro = !loading && tentouPainel && !dados

  useEffect(() => {
    // cache-buster: força buscar sempre a versão nova do CSV (evita cache do Google/navegador)
    const semCache = (u) => u + (u.indexOf('?') >= 0 ? '&' : '?') + 'cb=' + Date.now()
    let vivo = true
    // aba de links — falha aqui não quebra a página, só some o botão de assinar
    ;(async () => {
      for (const url of FONTES_LINKS) {
        try {
          const r = await fetch(semCache(url))
          if (!r.ok) continue
          const mapa = lerLinks(await r.text())
          if (!vivo) return
          if (Object.keys(mapa).length) { setLinks(mapa); return }
        } catch (e) { /* segue sem links */ }
      }
    })()

    return () => { vivo = false }
  }, [])

  const mes = mesSel || (dados && dados.meses.length ? dados.meses[dados.meses.length - 1] : null)

  // recorte do portfólio: só os robôs dele, financeiro multiplicado pelos lotes
  const vista = useMemo(() => {
    if (!dados || !portfolio) return { robos: dados ? dados.robos : [], capital: 0 }
    const nomes = new Set(getAllStrategyNames(portfolio))
    const ops = (mentOps || []).filter(o => nomes.has(o.ativo)).map(o => ({ ...o, res_1: o.res_op || 0 }))
    const lotes = {}; robosAtuais(portfolio).forEach(r => { lotes[r.name] = r.lotes || 1 })
    const robos = montarDados(applyLotesVersioned(ops, getConfigVersions(portfolio))).robos
      .map(r => (lotes[r.nome] > 1 ? { ...r, lotesPortfolio: lotes[r.nome] } : r))
    return { robos, capital: parseFloat(portfolio.capital_inicial) || 0 }
  }, [dados, portfolio, mentOps])

  const resumo = useMemo(() => {
    if (!dados || !mes) return null
    const colunas = dados.diasPorMes[mes] || []
    const porDia = {}
    colunas.forEach(c => {
      let fin = 0, pts = 0, temFin = false, temPts = false, robos = 0
      vista.robos.forEach(r => {
        const d = r.dias[c.chaveDia]
        if (!d) return
        robos++
        fin += d.financeiro; temFin = true
        if (d.pontos != null) { pts += d.pontos; temPts = true }
      })
      if (robos) porDia[c.chaveDia] = { dia: c.dia, financeiro: temFin ? fin : null, pontos: temPts ? pts : null, robos }
    })

    const chaves = Object.keys(porDia).sort()
    const totalFin = chaves.reduce((a, k) => a + (porDia[k].financeiro || 0), 0)
    const totalPts = chaves.reduce((a, k) => a + (porDia[k].pontos || 0), 0)
    const positivos = chaves.filter(k => porDia[k].financeiro > 0).length
    const fins = chaves.map(k => porDia[k].financeiro).filter(v => v != null)

    // ranking do mês: quem operou vem ordenado pelo resultado; logo abaixo,
    // os robôs disponíveis para assinatura que não operaram no período.
    const avaliados = vista.robos.map(r => {
      let fin = 0, pts = 0, dias = 0, temPts = false, ganhos = 0
      colunas.forEach(c => {
        const d = r.dias[c.chaveDia]
        if (!d) return
        dias++
        fin += d.financeiro
        if (d.financeiro > 0) ganhos++
        if (d.pontos != null) { pts += d.pontos; temPts = true }
      })
      const info = links ? links[r.nome.toUpperCase()] : null
      return { ...r, fin, pts: temPts ? pts : null, dias, ganhos,
        link: info && info.link ? info.link : '',
        apelido: (info && info.nome) || r.apelido || '' }
    })

    const operaram = avaliados.filter(r => r.dias > 0).sort((a, b) => b.fin - a.fin)
    const paradosComLink = avaliados
      .filter(r => r.dias === 0 && r.link)
      .sort((a, b) => a.nome.localeCompare(b.nome))
    const ranking = operaram.concat(paradosComLink)

    return {
      porDia, chaves, totalFin, totalPts,
      temPts: chaves.some(k => porDia[k].pontos != null),
      dias: chaves.length, positivos,
      melhor: fins.length ? Math.max.apply(null, fins) : null,
      pior: fins.length ? Math.min.apply(null, fins) : null,
      ranking, nOperaram: operaram.length,
      rentPct: vista.capital > 0 ? (totalFin / vista.capital) * 100 : null,
    }
  }, [dados, mes, links, vista])

  const diaAberto = diaSel && resumo && resumo.porDia[diaSel] ? diaSel : null
  const ehPontos = unidade === 'pontos'
  const fmt = ehPontos ? fmtPT : fmtRS
  const fmtCurto = ehPontos ? fmtPT : fmtRSc
  const valorDe = (o) => o == null ? null : (ehPontos ? o.pontos : o.financeiro)

  return (
    <div style={{ background: s.dark, minHeight: '100vh', color: s.text }}>

      {/* ── HERO ── */}
      <section style={{ maxWidth: 1100, margin: '0 auto', padding: '48px 32px 24px' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8,
          border: `1px solid ${s.accent}55`, borderRadius: 99, padding: '5px 16px',
          fontSize: 12, color: s.accent, fontWeight: 700, letterSpacing: '.08em',
          marginBottom: 20, background: `${s.accent}0d` }}>
          <span style={{ width: 6, height: 6, borderRadius: '50%', background: s.accent,
            display: 'inline-block', boxShadow: `0 0 8px ${s.accent}` }} />
          RESULTADO DIÁRIO DOS ROBÔS
        </div>

        <h1 style={{ fontSize: 'clamp(32px, 4.6vw, 52px)', fontWeight: 900,
          lineHeight: 1.06, letterSpacing: '-0.03em', marginBottom: 14 }}>
          Resultado dos robôs,<br />
          <span style={{ color: s.accent }}>pregão por pregão.</span>
        </h1>

        <p style={{ fontSize: 'clamp(15px, 1.5vw, 17px)', color: s.muted,
          lineHeight: 1.7, maxWidth: 640, marginBottom: 0 }}>
          O resultado de cada robô, pregão por pregão. Clique em um dia do calendário
          para ver quanto cada robô fez.
          {dados && dados.ultimoDia && (
            <> Último pregão lançado: <strong style={{ color: s.text }}>{rotuloDia(dados.ultimoDia)}</strong>.</>
          )}
        </p>
      </section>

      {/* ── ERRO / CARREGANDO ── */}
      {erro && (
        <section style={{ maxWidth: 760, margin: '0 auto 60px', padding: '0 32px' }}>
          <div style={{ background: s.card, border: `1px solid ${s.warning}44`,
            borderRadius: 14, padding: '28px 32px' }}>
            <div style={{ color: s.warning, fontWeight: 800, marginBottom: 10 }}>
              Não consegui carregar o resultado
            </div>
            <p style={{ color: s.muted, fontSize: 14, lineHeight: 1.7, margin: 0 }}>
              Atualize a página em alguns instantes.
            </p>
          </div>
        </section>
      )}

      {!erro && !dados && (
        <section style={{ maxWidth: 1100, margin: '0 auto 60px', padding: '0 32px', color: s.muted }}>
          Carregando...
        </section>
      )}

      {dados && resumo && (
        <>
          {/* ── SEU PORTFÓLIO ── */}
          {portfolios.length > 0 && (
            <section style={{ maxWidth: 1100, margin: '0 auto', padding: '8px 32px 0' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px 22px',
                padding: '16px 0', borderTop: `1px solid ${s.border}`, borderBottom: `1px solid ${s.border}` }}>
                <label htmlFor="rdm-portfolio" style={{ fontSize: 11, letterSpacing: '.16em', textTransform: 'uppercase', color: s.accent, fontFamily: "'Geist Mono', monospace" }}>
                  Seu portfólio
                </label>
                <div style={{ position: 'relative', minWidth: 260 }}>
                  <select id="rdm-portfolio" value={portId || ''} onChange={e => escolherPortfolio(Number(e.target.value) || null)}
                    style={{ appearance: 'none', WebkitAppearance: 'none', width: '100%', background: 'rgba(255,255,255,0.045)', color: s.text,
                      border: `1px solid ${portfolio ? s.accent : 'rgba(255,255,255,0.14)'}`, borderRadius: 10, padding: '10px 40px 10px 14px',
                      fontSize: 14, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer', outline: 'none' }}>
                    <option value="">Todos os robôs dos portfólios</option>
                    {LOGOS_PORTFOLIO.filter(l => portfolios.some(p => p.logo === l)).map(l => (
                      <optgroup key={l} label={ROTULO_LOGO[l]}>
                        {portfolios.filter(p => p.logo === l).map(p => (
                          <option key={p.id} value={p.id}>{p.name.trim()}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <svg viewBox="0 0 20 20" width="16" height="16" style={{ position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', color: s.muted }}>
                    <path d="M5 8l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </div>
                <div style={{ fontSize: 13, color: s.muted, flex: 1, minWidth: 220 }}>
                  {portfolio
                    ? <>Somando só os robôs de <strong style={{ color: s.text }}>{portfolio.name.trim()}</strong>{vista.robos.some(r => r.lotesPortfolio) ? ', com os lotes da configuração' : ''}.</>
                    : 'Escolha o seu portfólio pra ver o resultado dele no mês.'}
                </div>
              </div>
            </section>
          )}

          {/* ── CONTROLES ── */}
          <section style={{ maxWidth: 1100, margin: '0 auto', padding: '18px 32px 0',
            display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'center',
            justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {dados.meses.map(m => (
                <button key={m} onClick={() => { setMesSel(m); setDiaSel(null) }}
                  style={{ background: m === mes ? `${s.accent}1a` : s.card,
                    border: `1px solid ${m === mes ? s.accent : s.border}`,
                    color: m === mes ? s.accent : s.muted, borderRadius: 99,
                    padding: '8px 16px', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                  {rotuloMes(m)}
                </button>
              ))}
            </div>

            {resumo.temPts && (
              <div style={{ display: 'flex', background: s.card, border: `1px solid ${s.border}`,
                borderRadius: 99, padding: 3 }}>
                {[['financeiro', 'R$'], ['pontos', 'Pontos']].map(([k, rot]) => (
                  <button key={k} onClick={() => setUnidade(k)}
                    style={{ background: unidade === k ? s.accent : 'transparent',
                      color: unidade === k ? '#04140f' : s.muted, border: 'none',
                      borderRadius: 99, padding: '7px 18px', fontSize: 13,
                      fontWeight: 800, cursor: 'pointer' }}>
                    {rot}
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* ── FICHA DO MÊS ── */}
          <section style={{ maxWidth: 1100, margin: '0 auto', padding: '28px 32px 0' }}>
            <Ficha resumo={resumo} mes={mes} portfolio={portfolio} capital={vista.capital} ehPontos={ehPontos} ultimoDia={dados.ultimoDia} />
          </section>

          {/* ── CALENDÁRIO ── */}
          <section style={{ maxWidth: 1100, margin: '0 auto', padding: '36px 32px 0' }}>
            <h2 style={{ fontSize: 'clamp(19px, 2.4vw, 26px)', fontWeight: 800,
              letterSpacing: '-0.02em', marginBottom: 6 }}>
              {rotuloMes(mes)}
            </h2>
            <p style={{ color: s.muted, fontSize: 13, marginBottom: 18 }}>
              Clique em um dia para abrir o resultado de cada robô naquele pregão.
            </p>
            <Calendario mes={mes} porDia={resumo.porDia} diaSel={diaAberto}
              onDia={(k) => setDiaSel(k === diaSel ? null : k)}
              valorDe={valorDe} fmtCurto={fmtCurto} />
          </section>

          {/* ── DETALHE DO DIA ── */}
          {diaAberto && (
            <section style={{ maxWidth: 1100, margin: '0 auto', padding: '32px 32px 0' }}>
              <DetalheDoDia dia={diaAberto} robos={vista.robos} total={resumo.porDia[diaAberto]}
                ehPontos={ehPontos} onFechar={() => setDiaSel(null)} />
            </section>
          )}

          {/* ── RANKING DO MÊS ── */}
          <section style={{ maxWidth: 1100, margin: '0 auto', padding: '44px 32px 0' }}>
            <h2 style={{ fontSize: 'clamp(19px, 2.4vw, 26px)', fontWeight: 800,
              letterSpacing: '-0.02em', marginBottom: 6 }}>
              Como cada robô foi no mês
            </h2>
            <p style={{ color: s.muted, fontSize: 13, marginBottom: 18 }}>
              Acumulado de {rotuloMes(mes).toLowerCase()}, do melhor para o pior.
              {links && ' Dá para assinar cada robô separadamente. Os que ainda não estão disponíveis aparecem esmaecidos, e os que não operaram no mês ficam no fim da lista.'}
            </p>
            <div style={{ overflowX: 'auto', border: `1px solid ${s.border}`, borderRadius: 14 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 620, fontSize: 13 }}>
                <thead>
                  <tr style={{ background: s.surface }}>
                    <Th style={{ width: 46 }}>#</Th>
                    <Th>Robô</Th>
                    <Th>Ativo</Th>
                    <Th right>Pregões</Th>
                    <Th right>Dias +</Th>
                    {resumo.temPts && <Th right>Pontos</Th>}
                    <Th right>Financeiro</Th>
                    {links && <Th right>Assinar</Th>}
                  </tr>
                </thead>
                <tbody>
                  {resumo.ranking.map((r, i) => (
                    <tr key={r.nome} style={{ borderTop: `1px solid ${s.border}`,
                      opacity: links && !r.link ? 0.5 : 1,
                      background: r.dias === 0 ? 'rgba(255,255,255,0.02)' : 'transparent' }}>
                      <Td muted>{r.dias === 0 ? '–' : i + 1}</Td>
                      <Td>
                        <strong>{r.nome}</strong>
                        {r.apelido && (
                          <span style={{ color: s.muted, fontWeight: 400 }}> · {r.apelido}</span>
                        )}
                      </Td>
                      <Td muted>{r.ativo || '—'}</Td>
                      <Td right muted>{r.dias === 0 ? '—' : r.dias}</Td>
                      <Td right muted>{r.dias === 0 ? '—' : r.ganhos}</Td>
                      {resumo.temPts && (
                        <Td right cor={r.dias === 0 || r.pts == null ? s.muted : r.pts >= 0 ? s.pos : s.neg}>
                          {r.dias === 0 || r.pts == null ? '—' : fmtPT(r.pts)}
                        </Td>
                      )}
                      <Td right cor={r.dias === 0 ? s.muted : r.fin >= 0 ? s.pos : s.neg}>
                        {r.dias === 0 ? 'não operou' : <strong>{fmtRS(r.fin)}</strong>}
                      </Td>
                      {links && (
                        <Td right>
                          {r.link ? (
                            <a href={r.link} target="_blank" rel="noopener noreferrer"
                              style={{ display: 'inline-block', background: `${s.accent}1a`,
                                border: `1px solid ${s.accent}55`, color: s.accent,
                                borderRadius: 8, padding: '6px 14px', fontSize: 12,
                                fontWeight: 800, textDecoration: 'none', whiteSpace: 'nowrap',
                                transition: 'all .15s' }}
                              onMouseEnter={e => { e.currentTarget.style.background = s.accent; e.currentTarget.style.color = '#04140f' }}
                              onMouseLeave={e => { e.currentTarget.style.background = `${s.accent}1a`; e.currentTarget.style.color = s.accent }}>
                              Assinar →
                            </a>
                          ) : (
                            <span style={{ fontSize: 11.5, color: s.muted }}>em breve</span>
                          )}
                        </Td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ── CTA DE ASSINATURA ── */}
      <section style={{ maxWidth: 1100, margin: '0 auto', padding: '52px 32px 0' }}>
        <div style={{ background: `linear-gradient(135deg, ${s.accent}18, ${s.card})`,
          border: `1px solid ${s.accent}44`, borderRadius: 16, padding: '36px 40px',
          display: 'grid', gridTemplateColumns: '1fr auto', gap: 32, alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 11, color: s.accent, fontWeight: 700,
              letterSpacing: '.1em', textTransform: 'uppercase', marginBottom: 12 }}>
              🤖 Assine os robôs
            </div>
            <h2 style={{ fontSize: 'clamp(21px, 2.8vw, 30px)', fontWeight: 800,
              letterSpacing: '-0.02em', marginBottom: 12 }}>
              Quer esses robôs rodando na sua conta?
            </h2>
            <p style={{ color: s.muted, fontSize: 14, lineHeight: 1.7, maxWidth: 560, margin: 0 }}>
              São os mesmos robôs que você está vendo aqui, pregão a pregão, já com a
              configuração que eu uso. Ficou dúvida antes de assinar, é só me chamar.
            </p>
          </div>
          <div style={{ flexShrink: 0, display: 'grid', gap: 10 }}>
            <a href={LINK_ASSINATURA} target="_blank" rel="noopener noreferrer"
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                background: s.accent, color: '#04140f', padding: '15px 30px',
                borderRadius: 10, fontWeight: 800, fontSize: 15, textDecoration: 'none',
                boxSizing: 'border-box', transition: 'opacity .15s', whiteSpace: 'nowrap' }}
              onMouseEnter={e => e.currentTarget.style.opacity = '.85'}
              onMouseLeave={e => e.currentTarget.style.opacity = '1'}>
              Assinar os robôs →
            </a>
            <a href={WHATSAPP} target="_blank" rel="noopener noreferrer"
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                background: 'transparent', color: s.text, padding: '13px 30px',
                border: `1px solid ${s.border}`, borderRadius: 10, fontWeight: 700,
                fontSize: 14, textDecoration: 'none', boxSizing: 'border-box',
                transition: 'all .15s', whiteSpace: 'nowrap' }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = s.accent; e.currentTarget.style.color = s.accent }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = s.border; e.currentTarget.style.color = s.text }}>
              Tirar dúvida no WhatsApp
            </a>
          </div>
        </div>
      </section>

    </div>
  )
}

// ── Calendário do mês ────────────────────────────────────────────────────────

function Calendario({ mes, porDia, diaSel, onDia, valorDe, fmtCurto }) {
  const [ano, m] = mes.split('-').map(Number)
  const nDias = new Date(ano, m, 0).getDate()
  const offset = (new Date(ano, m - 1, 1).getDay() + 6) % 7

  const escala = Math.max(1, ...Object.values(porDia)
    .map(d => Math.abs(d.financeiro || 0)))

  const celulas = []
  for (let i = 0; i < offset; i++) celulas.push(null)
  for (let d = 1; d <= nDias; d++) celulas.push(d)

  return (
    <div style={{ background: s.card, border: `1px solid ${s.border}`, borderRadius: 14, padding: 18 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, marginBottom: 8 }}>
        {DIAS_SEMANA.map(d => (
          <div key={d} style={{ fontSize: 10, color: s.muted, textAlign: 'center',
            letterSpacing: '.06em', textTransform: 'uppercase', fontWeight: 700 }}>{d}</div>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6 }}>
        {celulas.map((d, i) => {
          if (d == null) return <div key={i} />
          const chave = `${mes}-${String(d).padStart(2, '0')}`
          const info = porDia[chave]
          const temOp = !!info
          const fin = temOp ? info.financeiro : null
          const cor = !temOp ? null : fin > 0 ? s.pos : fin < 0 ? s.neg : s.muted
          const inten = temOp ? Math.min(0.32, 0.07 + (Math.abs(fin) / escala) * 0.25) : 0
          const sel = diaSel === chave
          const v = valorDe(info)
          return (
            <div key={i} onClick={() => temOp && onDia(chave)}
              style={{ background: temOp ? corA(cor, inten) : 'rgba(255,255,255,0.02)',
                border: sel ? `2px solid ${s.accent}` : `1px solid ${temOp ? corA(cor, 0.38) : s.border}`,
                borderRadius: 10, padding: sel ? '8px 5px' : '9px 6px', minHeight: 66,
                cursor: temOp ? 'pointer' : 'default', transition: 'transform .12s',
                display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
              <div style={{ fontSize: 10, color: s.muted, fontWeight: 700 }}>{d}</div>
              {temOp && (
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 12, fontWeight: 800, color: cor, lineHeight: 1.2 }}>
                    {fmtCurto(v)}
                  </div>
                  <div style={{ fontSize: 9.5, color: s.muted, marginTop: 2 }}>
                    {info.robos} robô{info.robos === 1 ? '' : 's'}
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── Detalhe de um dia ────────────────────────────────────────────────────────

function DetalheDoDia({ dia, robos, total, ehPontos, onFechar }) {
  const linhas = robos
    .map(r => ({ nome: r.nome, ativo: r.ativo, lotes: r.lotes, ...(r.dias[dia] || {}) }))
    .filter(l => l.financeiro != null)
    .sort((a, b) => b.financeiro - a.financeiro)

  const temPts = linhas.some(l => l.pontos != null)

  return (
    <div style={{ background: s.card, border: `1px solid ${s.accent}44`, borderRadius: 14, padding: '22px 24px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start',
        gap: 16, flexWrap: 'wrap', marginBottom: 18 }}>
        <div>
          <div style={{ fontSize: 11, color: s.accent, letterSpacing: '.08em',
            textTransform: 'uppercase', fontWeight: 700, marginBottom: 4 }}>
            Pregão de {rotuloDia(dia)}
          </div>
          <div style={{ fontSize: 26, fontWeight: 900,
            color: total.financeiro >= 0 ? s.pos : s.neg, letterSpacing: '-0.02em' }}>
            {ehPontos && total.pontos != null ? fmtPT(total.pontos) : fmtRS(total.financeiro)}
          </div>
          {total.pontos != null && (
            <div style={{ fontSize: 12.5, color: s.muted, marginTop: 2 }}>
              {ehPontos ? fmtRS(total.financeiro) : fmtPT(total.pontos)} · {linhas.length} robô{linhas.length === 1 ? '' : 's'} operando
            </div>
          )}
        </div>
        <button onClick={onFechar}
          style={{ background: 'none', border: `1px solid ${s.border}`, color: s.muted,
            borderRadius: 8, padding: '7px 14px', fontSize: 12, cursor: 'pointer' }}>
          fechar
        </button>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 460, fontSize: 13 }}>
          <thead>
            <tr>
              <Th>Robô</Th>
              <Th>Ativo</Th>
              <Th right>Lotes</Th>
              {temPts && <Th right>Pontos</Th>}
              <Th right>Financeiro</Th>
            </tr>
          </thead>
          <tbody>
            {linhas.map(l => (
              <tr key={l.nome} style={{ borderTop: `1px solid ${s.border}` }}>
                <Td><strong>{l.nome}</strong></Td>
                <Td muted>{l.ativo || '—'}</Td>
                <Td right muted>{l.lotes}</Td>
                {temPts && (
                  <Td right cor={l.pontos == null ? s.muted : l.pontos >= 0 ? s.pos : s.neg}>
                    {l.pontos == null ? '—' : fmtPT(l.pontos)}
                  </Td>
                )}
                <Td right cor={l.financeiro >= 0 ? s.pos : s.neg}>
                  <strong>{fmtRS(l.financeiro)}</strong>
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── Auxiliares ───────────────────────────────────────────────────────────────

/* Ficha do mês: um extrato, não um painel. Número grande à esquerda
 * (resultado do mês), e à direita uma lista de linhas com fio, no estilo
 * de ficha técnica: rótulo à esquerda, valor tabular à direita. */
function Ficha({ resumo, mes, portfolio, capital, ehPontos, ultimoDia }) {
  const mesNome = MESES_LONGO[+mes.split('-')[1] - 1]
  const pct = (v) => (v > 0 ? '+' : '') + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%'
  const brl0 = (v) => 'R$ ' + v.toLocaleString('pt-BR', { maximumFractionDigits: 0 })
  const cor = resumo.totalFin >= 0 ? s.pos : s.neg
  const principal = ehPontos ? fmtPT(resumo.totalPts) : fmtRSc(resumo.totalFin)
  const secundario = resumo.temPts ? (ehPontos ? fmtRSc(resumo.totalFin) : fmtPT(resumo.totalPts)) : null

  const linhas = [
    portfolio && capital > 0 && { k: 'Capital recomendado', v: brl0(capital) },
    resumo.rentPct != null && { k: 'Rentabilidade no mês', v: pct(resumo.rentPct), cor: resumo.rentPct >= 0 ? s.pos : s.neg },
    { k: 'Pregões lançados', v: String(resumo.dias) },
    { k: 'Dias positivos', v: `${resumo.positivos} de ${resumo.dias}`, cor: resumo.positivos >= resumo.dias / 2 ? s.pos : undefined },
    { k: 'Melhor dia', v: fmtRSc(resumo.melhor), cor: s.pos },
    { k: 'Pior dia', v: fmtRSc(resumo.pior), cor: s.neg },
    { k: 'Robôs que operaram', v: String(resumo.nOperaram) },
  ].filter(Boolean)

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 1fr)', gap: '28px 64px',
      alignItems: 'start', borderTop: `1px solid rgba(255,255,255,0.14)`, paddingTop: 26 }} className="rdm-ficha">
      <style>{`
        @media (max-width: 760px) { .rdm-ficha { grid-template-columns: 1fr !important; gap: 22px !important; } }
      `}</style>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: s.pos, boxShadow: `0 0 10px ${s.pos}` }} />
          <span style={{ fontSize: 11.5, letterSpacing: '.16em', textTransform: 'uppercase', color: s.text, fontFamily: "'Geist Mono', monospace" }}>
            {portfolio ? portfolio.name.trim() : 'Todos os robôs'}
          </span>
        </div>
        <div style={{ fontSize: 13, color: s.muted, marginBottom: 6 }}>Resultado de {mesNome}</div>
        <div style={{ fontSize: 'clamp(44px, 6vw, 72px)', fontWeight: 600, letterSpacing: '-0.04em', lineHeight: 1, color: cor,
          fontFamily: "'Geist Mono', monospace", fontVariantNumeric: 'tabular-nums' }}>
          {principal}
        </div>
        {secundario && <div style={{ fontSize: 14, color: s.muted, marginTop: 10, fontFamily: "'Geist Mono', monospace" }}>{secundario}</div>}
        <div style={{ fontSize: 12.5, color: s.muted, marginTop: 18, lineHeight: 1.6, maxWidth: '40ch' }}>
          Soma dos pregões lançados até {rotuloDia(ultimoDia)}.
        </div>
      </div>
      <dl style={{ margin: 0 }}>
        {linhas.map((l, i) => (
          <div key={l.k} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 16,
            padding: '11px 0', borderBottom: `1px solid ${s.border}`, borderTop: i === 0 ? `1px solid ${s.border}` : 'none' }}>
            <dt style={{ fontSize: 13.5, color: s.muted }}>{l.k}</dt>
            <dd style={{ margin: 0, fontSize: 16, fontWeight: 600, color: l.cor || s.text, fontFamily: "'Geist Mono', monospace", fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{l.v}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function Th({ children, right, style }) {
  return (
    <th style={{ padding: '11px 13px', textAlign: right ? 'right' : 'left', fontSize: 10,
      letterSpacing: '.06em', textTransform: 'uppercase', color: s.muted,
      fontWeight: 700, whiteSpace: 'nowrap', ...(style || {}) }}>{children}</th>
  )
}

function Td({ children, right, muted, cor }) {
  return (
    <td style={{ padding: '11px 13px', textAlign: right ? 'right' : 'left',
      color: cor || (muted ? s.muted : s.text), whiteSpace: 'nowrap' }}>{children}</td>
  )
}

function corA(hex, a) {
  const h = hex.replace('#', '')
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`
}
