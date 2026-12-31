/**
 * publicar-resultados.cjs · Frantiesco Trader
 * Publica sozinho a página Resultados: gera os arquivos do My Dash e faz o push (a Vercel publica).
 * Rodado pela tarefa "FT Site - publicar resultados" (dias úteis, a cada 30 min das 18h45 às 23h45, e às 7h30).
 * Só publica quando o My Dash já tem todas as operações; com o Trade Quant Lab aberto ele fica atrasado e a
 * publicação fica para a próxima tentativa. Sem novidade, não faz nada. Só envia os dois arquivos de resultados.
 */
'use strict'
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const LOG = path.join(__dirname, 'publicar-resultados.local')
const ARQS = ['public/data/mentorados-ops.json', 'public/data/mentorados-portfolios.json']
const PAINEL = 'C:\\Projetos\\mentorados-dash'
const sair = (msg, cod = 0) => { fs.appendFileSync(LOG, `${new Date().toLocaleString('pt-BR')} ${msg}\n`); console.log(msg); process.exit(cod) }
const rodar = (cmd, args, cwd = __dirname) => {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 180000, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } })
  if (r.status !== 0) sair(`ERRO em ${path.basename(cmd)} ${args[0]}: ${(r.stderr || r.error?.message || '').trim().slice(-300)}`, 1)
  return r.stdout.trim()
}

const situacao = rodar(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/gravar-dash-tql.js', '--simular'], PAINEL)
const falta = JSON.parse(situacao.split(/\r?\n/).pop())
if (falta.entram || falta.saem) sair(`My Dash ainda não atualizado (faltam ${falta.entram}, sobram ${falta.saem}): feche o Trade Quant Lab. Tento de novo depois.`)

if (rodar('git', ['branch', '--show-current']) !== 'main') sair('Repositório fora do main: nada publicado.', 1)
if (rodar('git', ['status', '--porcelain', '--untracked-files=no'])) sair('Há alterações em andamento no site: nada publicado.', 1)
rodar('git', ['pull', '--ff-only', 'origin', 'main'])
if (rodar('git', ['log', 'origin/main..HEAD', '--oneline'])) sair('Há commits locais não enviados: nada publicado.', 1)

rodar(process.execPath, ['atualizar-resultados.cjs'])
if (!rodar('git', ['status', '--porcelain', '--', ...ARQS])) sair('Sem novidade.')
rodar('git', ['commit', '-m', 'Resultados do dia (automático)', '--', ...ARQS])
const p = spawnSync('git', ['push', 'origin', 'main'], { cwd: __dirname, encoding: 'utf8', timeout: 180000, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } })
if (p.status !== 0) { rodar('git', ['reset', '--hard', 'origin/main']); sair(`ERRO no push: ${(p.stderr || '').trim().slice(-300)}`, 1) }
sair('Publicado.')
