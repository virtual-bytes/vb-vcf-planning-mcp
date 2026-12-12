#!/usr/bin/env node
// VirtualBytes VCF planning as an MCP server (stdio, no dependencies).
// The answers come from the web tools' own code and data (model.generated.js, generated
// from the upgrade path advisor and the license core calculator).
//   VB_PLAN_LOG  append one JSON line per tool call to this file
import { appendFileSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { upgrade as U, license as L, TOOL_URL, LICENSE_URL } from './model.generated.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = JSON.parse(readFileSync(join(HERE, 'package.json'), 'utf8'));
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const IDS = U.VERSIONS.map((v) => v.id);

// ---------- helpers ----------

// "VCF 5.2.1", "5.2.1.0", "v9.1.0" -> a version id the advisor knows, or null.
function version(v) {
  let s = String(v ?? '').trim().toLowerCase().replace(/^(vmware cloud foundation|vcf)\s*/, '').replace(/^v/, '');
  if (IDS.includes(s)) return s;
  while (/\.0$/.test(s) && !IDS.includes(s)) s = s.slice(0, -2);
  return IDS.includes(s) ? s : null;
}
const unknownVersion = (v) => `Unknown VCF version "${v}". Known versions: ${IDS.join(', ')}.`;
// Notes from the calculators are trusted HTML: links become "label (url)", tags go.
const text = (h) => String(h).replace(/<a href="([^"]+)"[^>]*>([^<]*)<\/a>/g, '$2 ($1)').replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const result = (t, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });
const bullet = (a) => a.map((x) => `- ${x}`);

// ---------- upgrade_path ----------

function upgradePath({ from, to } = {}) {
  const f = version(from), t = version(to);
  if (!f) return result(unknownVersion(from), true);
  if (!t) return result(unknownVersion(to), true);
  const fv = U.getVer(f), tv = U.getVer(t);
  const link = `${TOOL_URL}?from=${f}&to=${t}`;
  // Same checks, in the same order, as the advisor's calculate().
  if (f === t) return result(`${fv.label} is already the target version. No upgrade is needed.`);
  if (IDS.indexOf(t) < IDS.indexOf(f)) return result('Downgrades are not supported. Choose a target version newer than the current version.', true);
  const path = U.findPath(f, t);
  if (!path && fv.released && tv.released && tv.released < fv.released)
    return result(`${fv.label} (${fv.released}) is newer than ${tv.label} (${tv.released}). Upgrades are forward-only: choose a target released after the current version.`, true);
  if (!path) return result(`No supported upgrade path from ${fv.label} to ${tv.label}. Check the Broadcom Product Interoperability Matrix.`, true);

  const hops = path.slice(0, -1).map((a, i) => ({ from: a, to: path[i + 1] }));
  const n = hops.length;
  const plan = U.planJson(f, t, fv, tv, n, hops);
  const out = [`# Upgrade ${fv.label} to ${tv.label}`, '',
    `Path: ${path.map((v) => U.label(v)).join(' → ')}`,
    `${n} hop${n > 1 ? 's' : ''}, ${n === 1 ? '1 maintenance window' : `${n} maintenance windows (minimum)`}.`,
    `Open in the upgrade path advisor: ${link}`];
  const notes = [];
  if (fv.eol) notes.push(`End of life: ${fv.label} no longer receives security patches from Broadcom. Upgrading to a supported version is strongly recommended.`);
  for (const nt of U.TARGET_NOTES.filter((x) => x.to === t)) notes.push((nt.level === 'warn' ? 'Warning: ' : '') + nt.text);
  if (n > 2) notes.push(`Multi-hop upgrade (${n} hops): complete each hop fully and successfully before the next. Do not skip intermediate versions.`);
  if (notes.length) out.push('', '## Notes', ...bullet(notes));
  for (const h of plan.hopsList) {
    out.push('', `## Hop ${h.step}: ${h.fromLabel} → ${h.toLabel}`, '', h.description || U.DEFAULT_NOTE._m);
    const pre = h.checklist.length ? h.checklist : U.DEFAULT_NOTE.prereqs;
    out.push('', 'Before you start:', ...bullet(pre));
    if (h.coreStack) {
      const s = h.coreStack;
      out.push('', `Core versions after this hop: ESX ${s.esx} · vCenter ${s.vcenter} · NSX ${s.nsx} · vSAN ${s.vsan} · SDDC Manager ${s.sddcManager}`);
    }
    if (h.bom) out.push(`Bill of materials: ${h.bom.total} components${h.bom.ga ? ` (GA ${h.bom.ga})` : ''}, ${h.bom.newInTarget} new, ${h.bom.addOns} add-ons. Use vcf_bom for the list.`);
    if (h.bom?.decommissioned?.length) out.push(`Removed in this hop: ${h.bom.decommissioned.join(', ')}.`);
    if (h.upgradeOrder?.steps?.length) {
      out.push('', 'Component upgrade order:');
      for (const st of h.upgradeOrder.steps) {
        const flags = [st.noUpgrade && 'no upgrade', st.isDeploy && 'deploy', st.notInSku && 'not in every SKU'].filter(Boolean);
        out.push(`${/^\d+$/.test(String(st.step)) ? `${st.step}.` : '-'} ${st.label}${flags.length ? ` (${flags.join(', ')})` : ''}${st.note ? `: ${st.note}` : ''}`);
      }
    }
    if (h.documentation.length) out.push('', 'Sources:', ...bullet(h.documentation.map((d) => `${d.label}: ${d.url}`)));
  }
  out.push('', '---', 'From the VirtualBytes upgrade path advisor, built from Broadcom release notes, upgrade guides and KB 314608. ' +
    'Check the Broadcom Product Interoperability Matrix and release notes before upgrading production.');
  return result(out.join('\n'));
}

// ---------- vcf_versions / vcf_bom ----------

function vcfVersions() {
  const rows = U.VERSIONS.slice().reverse().map((v) =>
    `| ${v.label} | ${v.released || ''} | ${v.eol ? 'yes' : ''} | ${v.esxi} | ${v.vcenter} | ${v.nsx} | ${v.vsan} | ${v.sddc} | ${v.bom ? v.bom.length : ''} |`);
  return result(['VCF versions the upgrade path advisor knows, newest first.', '',
    '| Version | Released | End of life | ESX | vCenter | NSX | vSAN | SDDC Manager | BOM items |', '|---|---|---|---|---|---|---|---|---|', ...rows,
    '', `Source: ${TOOL_URL} (Broadcom release notes and KB 314608).`].join('\n'));
}

const GROUPS = { lcm: 'Lifecycle', ops: 'Services', k8s: 'Kubernetes', svc: 'VCF Services', tools: 'Tools' };
function vcfBom({ version: v, group } = {}) {
  const id = version(v);
  if (!id) return result(unknownVersion(v), true);
  const ver = U.getVer(id);
  if (!ver.bom?.length) return result(`The advisor has a full bill of materials for VCF 9.x only. Core versions for ${ver.label}: ESX ${ver.esxi}, vCenter ${ver.vcenter}, NSX ${ver.nsx}, vSAN ${ver.vsan}, SDDC Manager ${ver.sddc}.`);
  const g = group && Object.keys(GROUPS).find((k) => k === group || GROUPS[k].toLowerCase() === String(group).toLowerCase());
  if (group && !g) return result(`Unknown group "${group}". Groups: ${Object.entries(GROUPS).map(([k, l]) => `${k} (${l})`).join(', ')}.`, true);
  const items = ver.bom.filter((x) => !g || x.grp === g);
  return result([`# ${ver.label} bill of materials${g ? `: ${GROUPS[g]}` : ''}`, '', `${items.length} components${ver.bomGa ? `, GA ${ver.bomGa}` : ''}.`, '',
    '| Component | Version | Group | Notes |', '|---|---|---|---|',
    ...items.map((x) => `| ${x.label} | ${x.ver} | ${GROUPS[x.grp] || x.grp} | ${[x.isNew && (x.newIn ? `new in ${x.newIn}` : 'new'), x.addon && 'add-on'].filter(Boolean).join(', ')} |`),
    '', `Source: ${TOOL_URL}?from=${id}&to=${id}`].join('\n'));
}

// ---------- license_cores / cpu_cores ----------

function cpuLine(c) { return `${c.name}: ${c.cores} cores${c.oneSocket ? ' (single-socket only)' : ''} · ${c.family} · ${c.href}`; }

function licenseCores({ product = 'vcf', unit = 'tib', clusters } = {}) {
  if (!['vcf', 'vvf'].includes(product)) return result('product must be vcf (VMware Cloud Foundation) or vvf (VMware vSphere Foundation).', true);
  if (!['tib', 'tb'].includes(unit)) return result('unit must be tib or tb.', true);
  if (!Array.isArray(clusters) || !clusters.length) return result('clusters must list at least one cluster.', true);
  if (clusters.length > 50) return result('At most 50 clusters.', true);
  const rows = [], lookups = [];
  for (const [i, c] of clusters.entries()) {
    let cores = c.cores_per_cpu;
    if ((cores === undefined || cores === null || cores === '') && c.cpu_model) {
      const r = L.cpuLookup(c.cpu_model);
      if (!r.hit) {
        return result(`Cluster ${c.name || i + 1}: "${c.cpu_model}" ${r.list.length ? `matches ${r.list.length} models; give cores_per_cpu or a fuller model name:\n` + r.list.slice(0, 12).map(cpuLine).join('\n') : 'is not a CPU model the calculator knows. Give cores_per_cpu.'}`, true);
      }
      cores = r.hit.cores;
      lookups.push(`${c.name || `Cluster ${i + 1}`}: ${cpuLine(r.hit)}`);
    }
    rows.push({ name: String(c.name ?? ''), hosts: String(c.hosts ?? ''), sockets: String(c.cpus_per_host ?? ''), cores: String(cores ?? ''),
      raw: String(c.raw_capacity ?? '0'), cpu: c.cpu_model ? String(c.cpu_model) : '' });
  }
  const r = L.compute({ product, unit, rows });
  const u = unit === 'tb' ? ' (entered in TB, converted to TiB)' : '';
  const out = [`# ${r.prod.name} core licensing`, '',
    `Cores to license: ${r.cores}${r.added ? ` (${r.phys} physical + ${r.added} added by the 16-core minimum)` : ''}`,
    `vSAN capacity included: ${r.ent} TiB${r.rounded ? ` (${r.entExact} rounded up)` : ''}`,
    `Raw vSAN capacity: ${r.raw} TiB${u}`,
    `vSAN add-on to buy: ${r.addon} TiB`, '',
    '| Cluster | Hosts | CPUs/host | Cores/CPU | Licensed cores | Raw TiB | Included TiB | Own shortfall TiB |', '|---|---|---|---|---|---|---|---|',
    ...r.rows.map((x) => (x.ok ? `| ${x.name} | ${x.hosts} | ${x.sockets} | ${x.coresPerCpu}${x.under ? ' (16 licensed)' : ''} | ${x.cores} | ${x.raw} | ${x.incl} | ${x.own} |`
      : `| ${x.name} | not counted: ${x.errs.join('; ')} | | | | | | |`))];
  if (lookups.length) out.push('', 'Cores from the CPU model:', ...bullet(lookups));
  out.push('', '## Notes', ...bullet(L.notes(r).map((nt) => text(nt.html))),
    '', '---', `From the VirtualBytes license core calculator (${LICENSE_URL}), rules from Broadcom KB 313548 and the VCF 9.1 licensing docs. ` +
    'Not a quote: confirm with your Broadcom partner.');
  return result(out.join('\n'), r.bad === rows.length);
}

function cpuCores({ model } = {}) {
  if (!String(model ?? '').trim()) return result('model is empty.', true);
  const r = L.cpuLookup(model);
  if (r.hit) return result(cpuLine(r.hit));
  if (!r.list.length) return result(`"${model}" is not in the calculator's list of ${L.CPUS.length} Intel Xeon and AMD EPYC models.`, true);
  return result(`"${model}" matches ${r.list.length} models:\n` + r.list.slice(0, 20).map(cpuLine).join('\n') + (r.list.length > 20 ? `\n…and ${r.list.length - 20} more.` : ''));
}

// ---------- tool list ----------

const RO = { readOnlyHint: true, openWorldHint: false };
const TOOLS = [
  { name: 'upgrade_path', title: 'VCF upgrade path',
    description: 'The supported upgrade path between two VMware Cloud Foundation versions (4.0 to 9.1.2): every hop, its prerequisites, ' +
      'the core component versions after it, the component upgrade order for 9.1 targets, release notes that matter, and Broadcom sources. ' +
      'Explains unsupported paths (downgrade, forward-only release dates). Use it instead of guessing VCF upgrade paths or versions.',
    inputSchema: { type: 'object', properties: { from: { type: 'string', description: 'Current version, e.g. 5.2.1 or "VCF 9.0.1".' },
      to: { type: 'string', description: 'Target version, e.g. 9.1.2.' } }, required: ['from', 'to'] }, annotations: RO, run: upgradePath },
  { name: 'vcf_versions', title: 'VCF versions',
    description: 'All VCF versions the advisor knows, with release date, end-of-life status and the ESX, vCenter, NSX, vSAN and SDDC Manager versions in each.',
    inputSchema: { type: 'object', properties: {} }, annotations: RO, run: vcfVersions },
  { name: 'vcf_bom', title: 'VCF bill of materials',
    description: 'The full bill of materials (every component and version) for a VCF 9.x release, optionally one group: lcm, ops, k8s, svc, tools.',
    inputSchema: { type: 'object', properties: { version: { type: 'string', description: 'e.g. 9.1.2' },
      group: { type: 'string', enum: Object.keys(GROUPS) } }, required: ['version'] }, annotations: RO, run: vcfBom },
  { name: 'license_cores', title: 'VCF / VVF core licensing',
    description: 'Cores to license for VMware Cloud Foundation (vcf) or vSphere Foundation (vvf), cluster by cluster, with the 16-core-per-CPU minimum, ' +
      'the vSAN TiB the cores include (pooled), and the vSAN add-on TiB to buy. Each rule cites its Broadcom source. ' +
      'Give cores_per_cpu, or cpu_model to look the cores up.',
    inputSchema: { type: 'object', properties: {
      product: { type: 'string', enum: ['vcf', 'vvf'], default: 'vcf' },
      unit: { type: 'string', enum: ['tib', 'tb'], default: 'tib', description: 'Unit of raw_capacity.' },
      clusters: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'object', properties: {
        name: { type: 'string' }, hosts: { type: 'integer', minimum: 1 }, cpus_per_host: { type: 'integer', minimum: 1, maximum: 16 },
        cores_per_cpu: { type: 'integer', minimum: 1, maximum: 1024 },
        cpu_model: { type: 'string', description: 'e.g. "Xeon Gold 6430" or "EPYC 9354"; used when cores_per_cpu is not given.' },
        raw_capacity: { type: 'number', minimum: 0, description: 'Raw vSAN capacity of the cluster; 0 or omitted if it has no vSAN.' } },
        required: ['hosts', 'cpus_per_host'] } } }, required: ['clusters'] }, annotations: RO, run: licenseCores },
  { name: 'cpu_cores', title: 'CPU cores',
    description: 'Cores per CPU for an Intel Xeon or AMD EPYC server CPU model, with the vendor spec page. Partial names list the matches.',
    inputSchema: { type: 'object', properties: { model: { type: 'string', description: 'e.g. "Gold 6430", "EPYC 9654", "6787P".' } }, required: ['model'] },
    annotations: RO, run: cpuCores },
];
const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

// ---------- call log (optional) ----------

const LOG = process.env.VB_PLAN_LOG?.replace(/^~(?=\/|$)/, homedir());
let client = '';
function logCall(name, args, r, ms) {
  if (!LOG) return;
  const line = { ts: new Date().toISOString(), client, tool: name, args: args || {}, ...(r?.isError || !r ? { error: true } : {}), ms };
  try { appendFileSync(LOG, JSON.stringify(line).slice(0, 4000) + '\n'); } catch { /* logging must never break the server */ }
}

// ---------- JSON-RPC over stdio ----------

const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const reply = (id, res) => send({ jsonrpc: '2.0', id, result: res });
const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

function handle(m) {
  const { id, method, params } = m;
  switch (method) {
    case 'initialize': {
      client = [params?.clientInfo?.name, params?.clientInfo?.version].filter(Boolean).join(' ');
      return reply(id, {
        protocolVersion: PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: PKG.name, title: 'VirtualBytes VCF planning', version: PKG.version },
        instructions: 'VMware Cloud Foundation planning answers from the VirtualBytes tools: upgrade paths and bills of materials (upgrade_path, ' +
          'vcf_versions, vcf_bom) and core licensing (license_cores, cpu_cores). Use these instead of recalling versions, paths or licensing rules; ' +
          'cite the sources and tool links they return.',
      });
    }
    case 'ping': return reply(id, {});
    case 'tools/list': return reply(id, { tools: TOOLS.map(({ run, ...t }) => t) });
    case 'tools/call': {
      const t = BY_NAME.get(params?.name);
      if (!t) return fail(id, -32602, `Unknown tool: ${params?.name}`);
      const t0 = performance.now();
      let r;
      try { r = t.run(params?.arguments || {}); } catch (e) { r = result(`Tool failed: ${e.message}`, true); }
      logCall(t.name, params?.arguments, r, Math.round(performance.now() - t0));
      return reply(id, r);
    }
    default:
      if (method?.startsWith('notifications/')) return undefined;
      if (id !== undefined && id !== null) return fail(id, -32601, `Method not found: ${method}`);
  }
}

if (process.argv.includes('--version')) { console.log(PKG.version); process.exit(0); }

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  let m;
  try { m = JSON.parse(line); } catch { return fail(null, -32700, 'Parse error'); }
  for (const msg of Array.isArray(m) ? m : [m]) handle(msg);
});
