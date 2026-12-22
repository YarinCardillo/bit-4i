#!/usr/bin/env node
// The agent's side of the editor: read the person's spot comments with the blocks around each one,
// answer or resolve them, list blocks, apply map operations. Everything goes through the
// server's HTTP API with the agent's author id.
//
//   node scripts/bit4i.mjs comments [--all]       open comments (all with --all), nearest blocks
//   node scripts/bit4i.mjs reply <id> <text>      answer a comment
//   node scripts/bit4i.mjs resolve <id>           mark it done
//   node scripts/bit4i.mjs blocks [--kind K] [--near X,Z] [--radius R]
//   node scripts/bit4i.mjs apply <ops.json | ->   [{ op: 'add'|'update'|'remove', ... }]
//   node scripts/bit4i.mjs models                 the furniture a block can name in `model`, and what each is for; the office's own too, when the server answers
//   node scripts/bit4i.mjs history                last revisions
//   node scripts/bit4i.mjs check <folder>        faults of an office folder, with what to do about each (needs no server)
//   node scripts/bit4i.mjs restore <rev>          the map as it was at that revision, as a new one (0: before any change)
//   node scripts/bit4i.mjs perf                   session medians by device and GPU
//
// A piece of furniture is placed by its model; without `parts` it has the model's own size (an office's own model needs them):
//   [{ "op": "add", "zone": "Lounge", "entry": { "id": "sofa-1", "kind": "custom", "model": "sofa", "label": "Sofa", "pos": [4, 0, 2], "rot": 90 } }]
//
// BIT4I_MODEL optionally labels assistant replies and resolutions.
// BIT4I_URL picks the server (default http://127.0.0.1:8080). BIT4I_ADMIN_TOKEN, the server's own setting, is sent as the
// administrator credential that comments, history and map operations require.
import { readFileSync } from 'node:fs';
import { FURNITURE } from '../src/shared/furniture.js';
import { officeFurniture } from '../src/shared/office.js';

const BASE = (process.env.BIT4I_URL ?? 'http://127.0.0.1:8080').replace(/\/$/, '');
const AUTHOR = 'claude';
const TOKEN = process.env.BIT4I_ADMIN_TOKEN;
const LOOPBACK = ['127.0.0.1', '[::1]', 'localhost'];
// The credential never travels in the clear: https, or this machine.
const { protocol, hostname } = new URL(BASE);
if (TOKEN && protocol !== 'https:' && !LOOPBACK.includes(hostname)) {
  console.error('BIT4I_ADMIN_TOKEN is set: BIT4I_URL must be https, or 127.0.0.1, ::1 or localhost');
  process.exit(2);
}
const ASSISTANT = { role: 'assistant', author: process.env.BIT4I_MODEL };
const NEAREST = 4;

async function api(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body && { 'content-type': 'application/json' }),
      ...(TOKEN && { authorization: 'Bearer ' + TOKEN })
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${data?.error ?? res.status}`);
  return data;
}

const blocksOf = (map) => map.zones.flatMap((z) => z.blocks.map((b) => ({ ...b, zone: z.name })));
const dist = (b, x, z) => Math.hypot(b.pos[0] - x, b.pos[2] - z);
const fmt = (n) => Number(n).toFixed(2);
const line = (b, x, z) => `${b.id}  ${b.kind}  "${b.label}"  at ${fmt(b.pos[0])}, ${fmt(b.pos[2])}${x === undefined ? '' : `  (${fmt(dist(b, x, z))} m)`}`;

const commands = {
  async perf() {
    const rows = await api('GET', '/api/perf');
    console.log(['Device', 'GPU', 'Sessions', 'Median avg FPS', 'Median 1% low', 'Median draw calls', 'Last day'].join('\t'));
    for (const row of rows) {
      console.log([row.device, row.gpu, row.sessions, fmt(row.avgFps), fmt(row.lowFps), row.drawCalls, row.lastDay].join('\t'));
    }
  },
  async comments(args) {
    const all = args.includes('--all');
    const [comments, { map }] = await Promise.all([api('GET', '/api/comments'), api('GET', '/api/map')]);
    const blocks = blocksOf(map).filter((b) => !b.isFloor);
    comments.forEach((c, i) => {
      if (!all && c.status !== 'open') return;
      const [x, y, z] = c.pos;
      console.log(`#${i + 1}  ${c.id}  ${c.status}  by ${c.author}, ${c.createdAt}`);
      console.log(`  "${c.text}"`);
      console.log(`  at x ${fmt(x)}, z ${fmt(z)} (height ${fmt(y)})${c.entryId ? `, tapped on ${c.entryId}` : ''}`);
      for (const r of c.replies) console.log(`  reply by ${r.author}: "${r.text}"`);
      for (const b of [...blocks].sort((p, q) => dist(p, x, z) - dist(q, x, z)).slice(0, NEAREST)) console.log(`    near: ${line(b, x, z)}`);
      console.log('');
    });
  },
  async reply([id, ...words]) {
    if (!id || !words.length) throw new Error('usage: reply <id> <text>');
    await api('POST', `/api/comments/${id}/replies`, { ...ASSISTANT, text: words.join(' ') });
    console.log(`replied to ${id}`);
  },
  async resolve([id]) {
    if (!id) throw new Error('usage: resolve <id>');
    await api('PATCH', `/api/comments/${id}`, { ...ASSISTANT, status: 'resolved' });
    console.log(`resolved ${id}`);
  },
  async blocks(args) {
    const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
    const { rev, map } = await api('GET', '/api/map');
    const kind = opt('--kind');
    const near = opt('--near')?.split(',').map(Number);
    const radius = Number(opt('--radius') ?? 3);
    let list = blocksOf(map).filter((b) => !kind || b.kind === kind);
    if (near) list = list.filter((b) => dist(b, near[0], near[1]) <= radius).sort((p, q) => dist(p, ...near) - dist(q, ...near));
    console.log(`rev ${rev}, ${list.length} blocks`);
    for (const b of list) console.log(`${b.zone}: ${line(b, near?.[0], near?.[1])}`);
  },
  async apply([file]) {
    if (!file) throw new Error('usage: apply <ops.json | ->');
    const ops = JSON.parse(readFileSync(file === '-' ? 0 : file, 'utf8'));
    const { rev } = await api('POST', '/api/map/ops', { author: AUTHOR, ops });
    console.log(`applied ${ops.length} ops, rev ${rev}`);
  },
  async check([folder]) {
    if (!folder) throw new Error('usage: check <office folder>');
    const { reportFolder } = await import('./office-check.mjs');
    process.exitCode = reportFolder(folder);
  },
  async models() {
    for (const [model, { kind, use }] of Object.entries(FURNITURE)) console.log(`${model}  ${kind}  ${use}`);
    const answer = await api('GET', '/api/map').catch(() => null); // the list above needs no server
    if (answer?.office) for (const model of officeFurniture(answer.office)) console.log(`${model}  custom  the office's own: give the block its "parts"`);
  },
  async restore([rev]) {
    if (!/^\d+$/.test(rev ?? '')) throw new Error('usage: restore <rev>');
    console.log(`restored rev ${rev}, now rev ${(await api('POST', `/api/history/${rev}/restore`, { author: AUTHOR })).rev}`);
  },
  async history() {
    for (const h of (await api('GET', '/api/history')).slice(0, 20)) console.log(`rev ${h.rev}  ${h.author}  ${h.at}  ${h.count} ops`);
  }
};

const [name, ...args] = process.argv.slice(2);
if (!commands[name]) {
  console.error(`commands: ${Object.keys(commands).join(', ')} (see the top of this file)`);
  process.exit(2);
}
commands[name](args).catch((error) => {
  console.error(error.message);
  process.exit(1);
});
