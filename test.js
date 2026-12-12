// node mcp/planning/test.js  (-v prints sample answers)
// The cases are the web tools' own check-page cases (cases.mjs), so the MCP server is held
// to the same expectations as the tools.
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { upgrade as U, license as L } from './model.generated.js';
import { fromToolSource, loadCases } from './cases.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const VERBOSE = process.argv.includes('-v');
let failed = 0;
const check = (ok, label, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok || !detail ? '' : '\n     ' + detail}`); if (!ok) failed++; };

// 0. Next to the tools' source: the generated model matches the tools as they are now.
if (fromToolSource) {
  const b = spawnSync(process.execPath, [join(HERE, 'build.mjs'), '--check'], { encoding: 'utf8' });
  check(b.status === 0, 'model.generated.js is up to date with the tools', (b.stderr || b.stdout).trim());
}

// 1. License cases from the calculator's check page.
const C = loadCases();
const ctx = { CASES: C.license, OWN: C.own, CPUQ: C.cpu };
const close = (a, e) => (typeof a === 'number' && typeof e === 'number' ? Math.abs(a - e) < 0.001 : a === e);
const KEYS = ['cores', 'phys', 'added', 'underCpus', 'ent', 'raw', 'addon', 'bad'];
let ok = 0;
for (const [what, s, exp] of ctx.CASES) {
  const r = L.compute(JSON.parse(JSON.stringify(s)));
  const got = KEYS.map((k) => r[k]);
  if (got.every((g, i) => close(g, exp[i]))) ok++; else check(false, `license case: ${what}`, `got ${got} want ${exp}`);
}
check(ok === ctx.CASES.length, `license compute: ${ok}/${ctx.CASES.length} check-page cases`);
ok = 0;
for (const [what, s, exp] of ctx.OWN) {
  const own = L.compute(JSON.parse(JSON.stringify(s))).rows.map((x) => x.own);
  if (own.every((g, i) => g === exp[i])) ok++; else check(false, `own shortfall: ${what}`, `got ${own} want ${exp}`);
}
check(ok === ctx.OWN.length, `per-cluster shortfall: ${ok}/${ctx.OWN.length} check-page cases`);
ok = 0;
for (const [q, exp] of ctx.CPUQ) {
  const r = L.cpuLookup(q), got = r.hit ? `${r.hit.name}|${r.hit.cores}` : `none|${r.list.length}`;
  if (got === exp) ok++; else check(false, `cpu lookup "${q}"`, `got ${got} want ${exp}`);
}
check(ok === ctx.CPUQ.length, `CPU lookup: ${ok}/${ctx.CPUQ.length} check-page cases`);

// 2. Upgrade paths: every findPath assertion in the advisor's check page.
const PATHS = C.paths;
ok = 0;
for (const p of PATHS) {
  const got = U.findPath(p.from, p.to), v = p.len ? got?.length : got;
  if (JSON.stringify(v) === JSON.stringify(p.want)) ok++; else check(false, `findPath ${p.from} → ${p.to}`, `got ${JSON.stringify(v)} want ${JSON.stringify(p.want)}`);
}
check(PATHS.length >= 20 && ok === PATHS.length, `upgrade paths: ${ok}/${PATHS.length} check-page assertions`);

// 3. The server over stdio.
const srv = spawn(process.execPath, [join(HERE, 'server.js')], { stdio: ['pipe', 'pipe', 'inherit'] });
const waiting = new Map();
createInterface({ input: srv.stdout }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); waiting.delete(m.id); });
let next = 1;
const rpc = (method, params) => new Promise((res) => { const id = next++; waiting.set(id, res); srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const call = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result;
const T = (r) => r.content[0].text;
const show = (label, r) => { if (VERBOSE) console.log(`\n--- ${label}\n${T(r)}\n`); };

const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
check(init.result?.protocolVersion === '2025-06-18', 'initialize');
const tools = (await rpc('tools/list', {})).result.tools;
check(tools.map((t) => t.name).join() === 'upgrade_path,vcf_versions,vcf_bom,license_cores,cpu_cores' && tools.every((t) => !t.run), 'tools/list');

let r = await call('upgrade_path', { from: 'VCF 4.0', to: '9.1.1.0' });
show('upgrade_path 4.0 -> 9.1.1', r);
check(!r.isError && T(r).includes('Path: VCF 4.0 → VCF 4.1 → VCF 4.4 → VCF 4.5 → VCF 5.2 → VCF 9.1.1') && T(r).includes('## Hop 5:') &&
  /End of life/.test(T(r)) && /Multi-hop upgrade \(5 hops\)/.test(T(r)) && /knowledge\.broadcom\.com/.test(T(r)), 'upgrade_path: multi-hop with notes and sources');
r = await call('upgrade_path', { from: '5.2.1', to: '9.1.2' });
check(/Trust store change in 9\.1\.2/.test(T(r)) && /Component upgrade order:/.test(T(r)) && /Bill of materials: 51 components/.test(T(r)), 'upgrade_path: 9.1.2 target has trust-store warning, order and BOM');
r = await call('upgrade_path', { from: '5.2.4', to: '9.1' });
check(r.isError && /forward-only/.test(T(r)), 'upgrade_path: forward-only release dates explained', T(r));
r = await call('upgrade_path', { from: '9.1', to: '5.2' });
check(r.isError && /Downgrades are not supported/.test(T(r)), 'upgrade_path: downgrade refused');
r = await call('upgrade_path', { from: '9.1.2', to: '9.1.2' });
check(!r.isError && /No upgrade is needed/.test(T(r)), 'upgrade_path: same version');
r = await call('upgrade_path', { from: '8.0', to: '9.1' });
check(r.isError && /Unknown VCF version "8.0"/.test(T(r)), 'upgrade_path: unknown version lists the known ones');

r = await call('vcf_versions', {});
check(/\| VCF 9\.1\.2 \| 2026-11-24 \|/.test(T(r)) && (T(r).match(/^\| VCF /gm) || []).length === U.VERSIONS.length, 'vcf_versions: every version');
r = await call('vcf_bom', { version: '9.1.2', group: 'lcm' });
show('vcf_bom 9.1.2 lcm', r);
check(!r.isError && /VCF Installer \/ SDDC Manager \| 9\.1\.2\.0 \|/.test(T(r)), 'vcf_bom: 9.1.2 lifecycle group');
r = await call('vcf_bom', { version: '5.2' });
check(!r.isError && /9\.x only/.test(T(r)), 'vcf_bom: pre-9 versions give core versions');

// License through the tool: the KB 313548 table cases, with numbers as an agent sends them.
ok = 0;
const plain = ctx.CASES.filter(([, s, e]) => e[7] === 0 && s.rows.every((x) => /^\d+(\.\d+)?$/.test(x.raw)));
for (const [what, s, exp] of plain) {
  const res = await call('license_cores', { product: s.product, unit: s.unit, clusters: s.rows.map((x) => ({ name: x.name, hosts: +x.hosts, cpus_per_host: +x.sockets, cores_per_cpu: +x.cores, raw_capacity: +x.raw })) });
  const cores = +(/Cores to license: (\d+)/.exec(T(res)) || [])[1], addon = +(/vSAN add-on to buy: (\d+) TiB/.exec(T(res)) || [])[1];
  if (!res.isError && cores === exp[0] && addon === exp[6]) ok++; else check(false, `license_cores: ${what}`, T(res).slice(0, 300));
}
check(ok === plain.length && ok >= 10, `license_cores tool: ${ok}/${plain.length} check-page cases`);
r = await call('license_cores', { product: 'vcf', clusters: [{ name: 'wld01', hosts: 6, cpus_per_host: 2, cpu_model: 'Xeon Gold 6430', raw_capacity: 400 }] });
show('license_cores with a CPU model', r);
check(/Cores to license: 384/.test(T(r)) && /Intel Xeon Gold 6430: 32 cores/.test(T(r)) && /vSAN add-on to buy: 16 TiB/.test(T(r)) && /KB 313548 \(https:/.test(T(r)), 'license_cores: CPU model fills cores; notes cite KB 313548');
r = await call('license_cores', { clusters: [{ hosts: 2, cpus_per_host: 2, cpu_model: '6980' }] });
check(r.isError && /matches 2 models/.test(T(r)), 'license_cores: ambiguous CPU model lists candidates');
r = await call('license_cores', { product: 'vvf', clusters: [{ hosts: 1, cpus_per_host: 1, cores_per_cpu: 18, raw_capacity: 5 }] });
check(/Uncertain:/.test(T(r)) && /vSAN capacity included: 5 TiB \(4\.5 rounded up\)/.test(T(r)), 'license_cores: VVF rounding flagged as uncertain');
r = await call('license_cores', { clusters: [{ hosts: 0, cpus_per_host: 2, cores_per_cpu: 16 }] });
check(r.isError && /hosts must be a whole number from 1/.test(T(r)), 'license_cores: invalid row is an error');
r = await call('cpu_cores', { model: 'AMD EPYC 9654 96-Core Processor' });
check(/AMD EPYC 9654: 96 cores/.test(T(r)), 'cpu_cores: host string');
const bad = await rpc('tools/call', { name: 'nope', arguments: {} });
check(bad.error?.code === -32602, 'unknown tool is a JSON-RPC error');

srv.kill();
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
