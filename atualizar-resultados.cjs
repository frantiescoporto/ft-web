/**
 * atualizar-resultados.cjs · Frantiesco Trader
 * Atualiza só os resultados do site (mentorados-ops.json e mentorados-portfolios.json) a partir do
 * My Dash do Trade Quant Lab, a mesma base do painel. Não mexe em robots.json nem em portfolios.json.
 * Portfólio que ainda não está no site não entra sozinho: publicar um novo é com `npm run data`.
 * Uso: npm run resultados
 */
'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')
const Database = require('better-sqlite3')

const DB = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Trade Quant Lab', 'robots.db')
const DIR = path.join(__dirname, 'public', 'data')
const ler = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))

const db = new Database(DB, { readonly: true })
const noSite = new Set(ler('mentorados-portfolios.json').map(p => p.id))
const portfolios = db.prepare('SELECT id, name, robots_json, capital_inicial, cor, logo, config_versions FROM mentorados_portfolios ORDER BY name').all().filter(p => noSite.has(p.id))

// Composição com data futura (ex.: a do mês que vem) só vai para o site quando a data chegar
const agora = new Date()
const hoje = `${agora.getFullYear()}${String(agora.getMonth() + 1).padStart(2, '0')}${String(agora.getDate()).padStart(2, '0')}`
for (const p of portfolios) {
  const todas = JSON.parse(p.config_versions || '[]')
  const cv = todas.filter(v => !v.valid_from || String(v.valid_from) <= hoje)
  if (!cv.length || cv.length === todas.length) continue
  p.config_versions = JSON.stringify(cv)
  p.robots_json = cv.slice().sort((a, b) => String(b.valid_from || '').localeCompare(String(a.valid_from || '')))[0].robots_json
}

const robos = new Set()
const juntar = (j) => { try { JSON.parse(j || '[]').forEach(r => robos.add(typeof r === 'string' ? r : r.name)) } catch { /* sem robôs */ } }
portfolios.forEach(p => { juntar(p.robots_json); JSON.parse(p.config_versions || '[]').forEach(v => juntar(v.robots_json)) })

const ops = db.prepare('SELECT abertura, fechamento, ativo, lado, qtd, res_op, res_op_pct FROM dash_operations ORDER BY abertura, id').all().filter(o => robos.has(o.ativo))
db.close()

const antes = ler('mentorados-ops.json').filter(o => robos.has(o.ativo)).length
if (!portfolios.length || ops.length < antes * 0.95) {
  console.error(`ERRO: vieram ${ops.length} operações e o site tem ${antes}. Nada foi gravado.`)
  process.exit(1)
}
fs.writeFileSync(path.join(DIR, 'mentorados-portfolios.json'), JSON.stringify(portfolios))
fs.writeFileSync(path.join(DIR, 'mentorados-ops.json'), JSON.stringify(ops))
console.log(`Resultados do site: ${portfolios.length} portfólios, ${ops.length} operações (antes ${antes}).`)
