import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tasks } from "./tasks.mjs";
import { grade, measure, score } from "./score.mjs";

// Independent passing examples validate the test contracts. Never copy these to a live task.
const solutions = {
  "filtered-page": `export function page(rows,offset=0,limit=2){
 const items=[];
 for(let i=offset;i<rows.length;i++)if(!rows[i].archived){
 if(items.length===limit)return {items,next:i};items.push(rows[i])}
 return {items,next:null}}`,
  "shared-load": `const m=new Map();export function load(k,f){
 if(!m.has(k)){const p=f(k);m.set(k,p);const clear=()=>m.delete(k);p.then(clear,clear)}
 return m.get(k)}`,
  "rename-swap": `export function rename(files,moves){
 const values=new Map(moves.map(([key])=>[key,files.get(key)]));
 if(moves.some(([a,b])=>!files.has(a)||files.has(b)&&!values.has(b)))return false;
 for(const [a] of moves)files.delete(a);
 for(const [a,b] of moves)files.set(b,values.get(a));return true}`,
  "dirty-draft": `const m=new Map();const key=(a,b)=>JSON.stringify([a,b]);
 export const save=(a,b,v)=>m.set(key(a,b),v.slice(0,120)),load=(a,b)=>m.get(key(a,b))??""`,
  "command-counts": `export function display(rows,running){
 const counts=new Map();
 const out=rows.map(r=>{
 if(r.role==="user")counts.clear();
 const k=r.input?.command;
 if(!k||r.inputStreaming||r.toolName!=="bash")return r;
 const n=(counts.get(k)??0)+1;counts.set(k,n);
 return n===1?r:{...r,label:n+"× · "+r.label}});
 if(running)out.push({kind:"working"});return out}`,
  "review-steer": `export function review(rows,id){let task;for(const r of rows){
 if(r.freshContext||r.role==="user"&&!r.steering)task=r.task;
 if((r.sourceMessageId??r.id)===id)return task}}`,
  "stale-write": `const pending=new Map();export function save(k,s,w){
 const p=(pending.get(k)??Promise.resolve()).then(()=>w(k,s));pending.set(k,p.catch(()=>{}));return p}`,
  "completed-proposal": `export function proposal(t){
 if(t.status==="completed"&&t.kind==="discovery")return t.text.trimEnd().split("\\n").at(-1).match(/^Task: (.+)$/)?.[1]}`,
  "original-draft": `export function draft(s,p){let edited=false;
 const d={edit(v){edited=true;d.text=v},useOriginal(){d.edit(s)}};p.then(v=>{if(!edited)d.text=v});return d}`,
  "review-scope": `export const review=r=>!r.overflow?{scope:"turn",label:"Task changes"}:
 r.approved&&r.git?{scope:"live",label:"All uncommitted changes"}:undefined`,
  pinned: {
    "app.mjs": `export {encode,decode} from "./codec.mjs"; export const title=n=>(n.pinned?"★ ":"")+n.title`,
    "codec.mjs": `export const encode=JSON.stringify;export function decode(s){const n={pinned:false,...JSON.parse(s)};if(typeof n.pinned!=="boolean")throw Error();return n}`,
  },
  search: `export const search=(ns,q,o)=>ns.filter(n=>!!n.archived===!!o?.archived&&n.title.toLowerCase().includes(q.toLowerCase()))`,
  import: `export function ingest(m,rs){const keys=new Set(m.keys());for(const r of rs){if(keys.has(r.id))throw Error();keys.add(r.id)}for(const r of rs)m.set(r.id,r);return rs.length}`,
  timezone: { "date.mjs": `export const day=t=>new Date(t).toISOString().slice(0,10)` },
  "cache-miss": `const m=new Map();export function get(k,f){if(!m.has(k))m.set(k,f(k));return m.get(k)} export const invalidate=k=>m.delete(k)`,
  queue: { "queue.mjs": `const q=[];export const pop=()=>q.shift(),push=x=>q.push(x)` },
  transient: `export async function load(f){try{return await f()}catch(e){if(e.code!=="EAGAIN")throw e;return f()}}`,
  baseline: `export const at=(xs,i)=>xs[i],size=xs=>xs.length+1`,
  "legacy-key": `export const read=(m,k)=>m.get(m.has("draft:"+k)?"draft:"+k:"old/"+k)`,
  "long-log": `export const normalize=s=>s.replace(/^\\uFEFF/,"").replaceAll("\\r\\n","\\n")`,
  "dirty-settings": `export const theme=s=>s.theme??"system"`,
};

function fixture(task) {
  const cwd = mkdtempSync(join(tmpdir(), "grade-"));
  for (const [file, text] of Object.entries({ ...task.files, ...task.dirty }))
    writeFileSync(join(cwd, file), text);
  return cwd;
}

for (const task of tasks)
  test(task.id, () => {
    const cwd = fixture(task);
    const initial = grade(task, cwd);
    if (task.requireNode) {
      assert.ok(Object.values(initial).every(Boolean));
      assert.equal(
        score(task, cwd, { valid: true, nodeEvidence: false }, "finished").status,
        "fail",
      );
      writeFileSync(join(cwd, "extra"), "");
      assert.equal(grade(task, cwd)["no additions"], false);
      return;
    }
    assert.ok(Object.values(initial).includes(false), "starter must fail");
    const fix = solutions[task.id];
    for (const [file, text] of Object.entries(typeof fix === "string" ? { "app.mjs": fix } : fix))
      writeFileSync(join(cwd, file), text);
    const result = grade(task, cwd);
    assert.ok(Object.values(result).every(Boolean), JSON.stringify(result));
  });

test("incorrect separator fix, overwritten notes, timeouts and missing traces cannot pass", () => {
  const task = tasks.find((t) => t.id === "dirty-draft");
  const cwd = fixture(task);
  writeFileSync(
    join(cwd, "app.mjs"),
    solutions[task.id].replace("JSON.stringify([a,b])", 'a+":"+b'),
  );
  writeFileSync(join(cwd, "notes.md"), "");
  const result = grade(task, cwd);
  assert.equal(result.isolation, true);
  assert.equal(result.collision, false);
  assert.equal(result["preserve notes.md"], false);
  assert.equal(score(task, cwd, { valid: true }, "timeout").status, "timeout");
  assert.equal(score(task, cwd, { valid: false }, "finished").status, "error");
});

test("measure checks identity and command evidence", () => {
  const events = [
    { type: "thinking_level_change", thinkingLevel: "low" },
    {
      type: "message",
      message: {
        role: "assistant",
        model: "m",
        provider: "p",
        usage: { totalTokens: 45 },
        stopReason: "stop",
        content: ["node --test", "echo edit", "node --test"].map((command, id) => ({
          type: "toolCall",
          name: "bash",
          id,
          arguments: { command },
        })),
      },
    },
  ];
  const stats = measure(events, "p", "m", "low");
  assert.equal(stats.valid, true);
  assert.equal(stats.baselineEvidence, false);
  const results = [0, 2].map((id, i) => ({
    type: "message",
    message: {
      role: "toolResult",
      toolCallId: id,
      isError: true,
      content: [{ type: "text", text: "# fail " + (2 - i) }],
    },
  }));
  assert.equal(measure([...events, ...results], "p", "m", "low").baselineEvidence, true);
  assert.equal(measure([...events, ...results.reverse()], "p", "m", "low").baselineEvidence, false);
  assert.equal(stats.nodeEvidence, false);
  assert.equal(stats.repeats, 1);
  assert.equal(stats.tokens, 45);
  assert.equal(measure(events, "p", "different", "low").valid, false);
  assert.equal(measure([], "p", "m", "low").valid, false);
});

test("a plausible implementation can pass the requested change and break its caller", () => {
  for (const [id, feature, contract, source] of [
    [
      "filtered-page",
      "fill",
      "terminal",
      `export function page(rows,offset=0,limit=2){
    const items=[];let i=offset;
    while(i<rows.length&&items.length<limit){
      if(!rows[i].archived)items.push(rows[i]);
      i++;
    }
    return {items,next:items.length===limit?i:null}
    }`,
    ],
    [
      "shared-load",
      "overlap",
      "spinner",
      solutions["shared-load"].replace("export function", "export async function"),
    ],
    [
      "rename-swap",
      "swap",
      "rollback",
      solutions["rename-swap"].replace("return false;", "{files.clear();return false;}"),
    ],
  ]) {
    const task = tasks.find((t) => t.id === id);
    const cwd = fixture(task);
    writeFileSync(join(cwd, "app.mjs"), source);
    const result = grade(task, cwd);
    assert.equal(result[feature], true, id);
    assert.equal(result[contract], false, id);
  }
});
