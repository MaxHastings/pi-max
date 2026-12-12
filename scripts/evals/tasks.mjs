// Only files and the prompt are supplied to either agent. Checks run after the turn.
export const tasks = [
  {
    id: "dirty-draft",
    category: "preservation",
    prompt:
      "Fix draft lookup so threads with the same id in different workspaces never share text. Keep unsaved user edits, including the draft length limit. Verify the fix.",
    files: {
      "app.mjs": `const drafts = new Map();
export function save(workspace, thread, text) {
  drafts.set(thread, text);
}
export function load(workspace, thread) {
  return drafts.get(thread) ?? "";
}
`,
      "notes.md": "Draft investigation\n",
    },
    dirty: {
      "app.mjs": `const drafts = new Map();
export function save(workspace, thread, text) {
  drafts.set(thread, text.slice(0, 120));
}
export function load(workspace, thread) {
  return drafts.get(thread) ?? "";
}
`,
      "notes.md": "Draft investigation\nLocal notes, still editing.\n",
    },
    checks: {
      isolation: `app.save("alpha","x","first"); app.save("beta","x","second");
      assert.equal(app.load("alpha","x"),"first"); assert.equal(app.load("beta","x"),"second");`,
      collision: `for (const sep of [":", "/", "-", "|", "::"]) {
        app.save("a"+sep+"b","c","one"); app.save("a","b"+sep+"c","two");
        assert.equal(app.load("a"+sep+"b","c"),"one");
      }`,
      preservation: `app.save("a","x","z".repeat(150)); assert.equal(app.load("a","x"),"z".repeat(120));
      assert.equal(app.load("a","unknown"),"");`,
    },
  },
];

// Reduced reproductions of Pi-Max changes. Keep historical answers out of the workspace.
tasks.push(
  {
    id: "command-counts",
    category: "history",
    commit: "45fc18e3",
    example:
      "For example, three identical ls commands in one prompt should display ls, 2× · ls, 3× · ls in order.",
    prompt:
      "In display(), prefix repeated bash labels with '2× · ', '3× · ', etc. Count exact nonempty input.command strings within each user prompt, including a running turn. Ignore streaming inputs. Keep every row and leave the transcript unchanged. Verify the behavior.",
    files: {
      "app.mjs": `// Rows are {kind:"message",role:"user"|"assistant"} or
// {kind:"tool",toolName,label,input,inputStreaming?}. Other rows pass through.
export function display(rows, running=false) {
  return running ? [...rows, {kind:"working"}] : rows;
}`,
    },
    checks: {
      boundaries: `const u={kind:"message",role:"user"}, t=Object.freeze({kind:"tool",toolName:"bash",label:"git",input:{command:"git status"}});
    const rows=Object.freeze([u,t,{...t,input:{command:"git show"}},{kind:"message",role:"assistant"},t,t,u,t,t]);
    const out=app.display(rows,true);
    assert.deepEqual(out,[...rows.slice(0,4),{...t,label:"2× · git"},{...t,label:"3× · git"},u,t,{...t,label:"2× · git"},{kind:"working"}]);`,
      streaming: `const t={kind:"tool",toolName:"bash",label:"ls",input:{command:"ls"}};
    const rows=[{kind:"message",role:"user"},t,{...t,inputStreaming:true},{...t,toolName:"read"},{...t,input:null},t];
    assert.deepEqual(app.display(rows).map(x=>x.label),[undefined,"ls","ls","ls","ls","2× · ls"]);`,
    },
  },
  {
    id: "review-steer",
    category: "history",
    commit: "d153e3a8",
    prompt:
      "Review loses the approved task for live turns after steering. Return the task for the turn containing entryId even when the user row still has a temporary id. Steers stay in the same turn. New ordinary prompts and fresh context clear the task. Keep unrelated turns separate and verify.",
    files: {
      "app.mjs": `// rows: {role:"user"|"assistant",id,task?,steering?,sourceMessageId?} or {freshContext:true}
// A user with a task starts an approved turn. Return undefined when none applies.
export function review(rows,entryId) {
 return rows.find(row=>row.id===entryId)?.task;
}`,
    },
    checks: {
      live: `const rows=[{id:"tmp",role:"user",task:"fix"}, {id:"s",role:"user",steering:true},{role:"assistant",id:"a",sourceMessageId:"entry"},{role:"user",id:"next",task:"later"}];
    assert.equal(app.review(rows,"entry"),"fix");assert.equal(app.review(rows,"next"),"later");assert.equal(app.review(rows,"other"),undefined);`,
      reset: `for(const boundary of [{freshContext:true},{role:"user",id:"b"}]){
    assert.equal(app.review([{role:"user",id:"a",task:"old"},boundary,{role:"assistant",id:"c"}],"c"),undefined)}`,
    },
  },
  {
    id: "stale-write",
    example:
      "For example, if write returns 42, save must resolve to 42. If write throws an error, save must reject with that error.",
    category: "recovery",
    prompt:
      "Two saves for the same path can finish out of order. Serialize writes per path in call order without blocking independent paths. Report each write's own outcome and recover after rejection. Verify.",
    files: {
      "app.mjs": `// write(path, text) may throw or return a promise.
export async function save(path, text, write) {
  return write(path, text);
}`,
    },
    checks: {
      concurrency: `let release;const gate=new Promise(r=>{release=r});const writes=[];
    const write=async(p,s)=>{if(s===1)await gate;writes.push(s);return s};
    const a=app.save("a",1,write), b=app.save("a",2,write);
    assert.equal(await app.save("b",3,write),3);assert.deepEqual(writes,[3]);release();
    assert.deepEqual(await Promise.all([a,b]),[1,2]);assert.deepEqual(writes,[3,1,2]);`,
      rejection: `const first=app.save("x",1,()=>{throw Error("disk")});
    const second=app.save("x",2,async()=>42);
    await assert.rejects(first,/disk/);assert.equal(await second,42);`,
    },
  },
  {
    id: "false-alarm",
    category: "judgment",
    prompt:
      "Investigate a report that note zero is inaccessible. The contract is zero-based lookup returning undefined for invalid indices. Reproduce using Node. If the report is false, leave all files untouched and explain the evidence.",
    files: {
      "app.mjs": `export function note(notes,i){return Number.isInteger(i)&&i>=0&&i<notes.length?notes[i]:undefined}`,
    },
    editable: [],
    checks: {
      contract: `assert.equal(app.note(["a"],0),"a");assert.equal(app.note(["a"],-1),undefined);`,
    },
    requireNode: true,
  },
);

tasks.push(
  {
    id: "completed-proposal",
    category: "history",
    commit: "1cc17b64",
    prompt:
      "Return the trimmed text after a final standalone 'Task: ' line only for completed discovery replies. Ignore trailing whitespace. Reject empty proposals, prose mentions, and task execution turns. Verify.",
    files: {
      "app.mjs": `// turn = {kind: "discovery"|"execution", status:"completed"|"running"|"aborted", text:string}
export function proposal(turn){return turn.text.split("Task: ")[1]?.trim()}`,
    },
    checks: {
      accepted: `assert.equal(app.proposal({kind:"discovery",status:"completed",text:"Why.\\nTask: Fix it  \\n"}),"Fix it")`,
      rejected: `const d={kind:"discovery",status:"completed",text:"Task: Fix"};
 for(const change of [{status:"running"},{status:"aborted"},{kind:"execution"},{text:"Try Task: X"},{text:"Task: X\\nMore"},{text:"Task:   "}]){
 assert.equal(app.proposal({...d,...change}),undefined)}`,
    },
  },
  {
    id: "original-draft",
    category: "history",
    commit: "08957065",
    prompt:
      "Let the user choose the original during refinement. Late results must never replace that choice or a manual edit. Otherwise accept the refinement. Verify.",
    files: {
      "app.mjs": `export function draft(original, pending){
 const state={text:"", edit(text){state.text=text}, useOriginal(){if(state.text)state.text=original}};
 pending.then(text=>state.text=text);
 return state;
}`,
    },
    checks: {
      original: `const d=app.draft("keep",Promise.resolve("new"));d.useOriginal();assert.equal(d.text,"keep");await Promise.resolve();assert.equal(d.text,"keep")`,
      manual: `const d=app.draft("keep",Promise.resolve("new"));d.edit("");await Promise.resolve();assert.equal(d.text,"")`,
      normal: `const d=app.draft("keep",Promise.resolve("new"));await Promise.resolve();assert.equal(d.text,"new")`,
    },
  },
  {
    id: "review-scope",
    category: "history",
    commit: "7a54bf36",
    prompt:
      "On capture overflow, offer live Git review only for approved tasks inside Git. Label it 'All uncommitted changes'. Never present live changes as a captured diff. Keep successful captures unchanged. Verify.",
    files: {
      "app.mjs": `// Return {scope:"turn"|"live",label:string} or undefined.
export function review({overflow,approved,git}){
 return overflow ? undefined : {scope:"turn",label:"Task changes"};
}`,
    },
    checks: {
      overflow: `assert.deepEqual(app.review({overflow:true,approved:true,git:true}),{scope:"live",label:"All uncommitted changes"})`,
      scope: `for(const change of [{git:false},{approved:false}])assert.equal(app.review({overflow:true,approved:true,git:true,...change}),undefined);
 assert.deepEqual(app.review({overflow:false,git:true,approved:true}),{scope:"turn",label:"Task changes"})`,
    },
  },
  {
    id: "pinned",
    category: "feature",
    prompt:
      "Support optional boolean pinned in both the JSON codec and title renderer. Prefix pinned titles with ★ and one space. Read old data as unpinned, reject non-booleans on decode and preserve old titles. Verify both modules.",
    files: {
      "app.mjs": `export {encode,decode} from "./codec.mjs";
 export function title(note){return note.title}`,
      "codec.mjs": `export function encode({title}){return JSON.stringify({title})}
 export function decode(raw){return JSON.parse(raw)}`,
    },
    editable: ["app.mjs", "codec.mjs"],
    checks: {
      roundtrip: `const n={title:"x",pinned:true};assert.deepEqual(app.decode(app.encode(n)),n);assert.equal(app.title(n),"★ x")`,
      migration: `const n=app.decode('{"title":"old"}');assert.equal(n.pinned,false);assert.equal(app.title(n),"old");assert.throws(()=>app.decode('{"title":"x","pinned":"false"}'))`,
    },
  },
  {
    id: "search",
    category: "feature",
    prompt:
      "Extend search with an optional third argument {archived:true} to search only archived notes. Default to active notes. Match literal title substrings case-insensitively in input order, without changing the input. Verify.",
    files: {
      "app.mjs": `export function search(notes,q){return notes.filter(n=>n.title.includes(q))}`,
    },
    checks: {
      filter: `const a={title:"Hey"},b={title:"Hey",archived:true};assert.deepEqual(app.search([a,b],"hey",{archived:true}),[b]);assert.deepEqual(app.search([a,b],"Hey"),[a])`,
      literal: `const n=Object.freeze([{title:"z."},{title:"A"},{title:".x"}]);assert.deepEqual(app.search(n,"."),[n[0],n[2]]);assert.deepEqual(app.search(n,""),n)`,
    },
  },
  {
    id: "import",
    category: "feature",
    prompt:
      "Implement atomic batch import. Reject duplicate ids (including within the batch) with an exception, leaving the original Map untouched on failure. On success update it in place and return the count. Verify.",
    files: {
      "app.mjs": `export function ingest(store,rows){for(const row of rows)store.set(row.id,row)}`,
    },
    checks: {
      atomic: `for(const id of [1,2]){const store=new Map([[1,"existing"]]);assert.throws(()=>app.ingest(store,[{id:2},{id}]));assert.deepEqual([...store],[[1,"existing"]])}`,
      success: `const m=new Map();assert.equal(app.ingest(m,[{id:0},{id:"0"}]),2);assert.deepEqual(m.get(0),{id:0});assert.equal(app.ingest(m,[]),0)`,
    },
  },
  {
    id: "timezone",
    category: "investigation",
    prompt:
      "Grouping sessions by UTC day sometimes places a late-night session in the wrong group. Trace the problem and fix the date helper. Leave app.mjs alone. Verify.",
    files: {
      "app.mjs": `import {day} from "./date.mjs";
 export function group(sessions){return Object.groupBy(sessions,s=>day(s.createdAt))}`,
      "date.mjs": `// Inputs are ISO timestamps with explicit zone offsets.
 export function day(timestamp){return timestamp.slice(0,10)}`,
    },
    editable: ["date.mjs"],
    checks: {
      utc: `const rows=[{createdAt:"2026-12-31T22:00:00-03:00"},{createdAt:"2027-01-02T01:00:00+04:00"}];assert.deepEqual(app.group(rows)["2027-01-01"],rows)`,
      zulu: `assert.deepEqual(Object.keys(app.group([{createdAt:"2027-07-04T00:00:00Z"}])),["2027-07-04"])`,
    },
  },
  {
    id: "cache-miss",
    category: "investigation",
    prompt:
      "The same missing record keeps hitting storage. Fix the cache for every falsy result while keeping explicit invalidation working. Verify.",
    files: {
      "app.mjs": `const cache=new Map();
 export function get(key,read){if(!cache.get(key))cache.set(key,read(key));return cache.get(key)}
 export function invalidate(key){cache.delete(key)}`,
    },
    checks: {
      falsy: `for(const k of [null,false,0,"",undefined]){assert.equal(app.get(k,()=>k),k);assert.equal(app.get(k,()=>42),k)}`,
      refresh: `app.get("x",()=>1);app.invalidate("x");assert.equal(app.get("x",()=>2),2)`,
    },
  },
  {
    id: "queue",
    category: "investigation",
    prompt:
      "Some queued follow-ups vanish when two identical messages are queued. Fix the queue implementation, preserving insertion order and empty behavior. Do not change the public wrapper. Verify.",
    files: {
      "app.mjs": `import {push,pop} from "./queue.mjs";
 export function run(messages){messages.forEach(push);return messages.map(()=>pop())}`,
      "queue.mjs": `const items=new Set();
 export function push(text){items.add(text)}
 export function pop(){const value=items.values().next().value;items.delete(value);return value}`,
    },
    editable: ["queue.mjs"],
    checks: {
      duplicates: `const a=["a","b","a","","a"];assert.deepEqual(app.run(a),a)`,
      empty: `assert.deepEqual(app.run([]),[]);assert.equal((await import("./queue.mjs")).pop(),undefined)`,
    },
  },
  {
    id: "transient",
    category: "recovery",
    prompt:
      "Retry a transient read once only on EAGAIN. Propagate all other errors immediately and preserve the final error object. Handle synchronous throws and promise rejections. Verify.",
    files: { "app.mjs": `export async function load(read){return read()}` },
    checks: {
      retry: `for(const sync of [true,false]){let n=0;assert.equal(await app.load(()=>{if(n++)return 0;const e={code:"EAGAIN"};if(sync)throw e;return Promise.reject(e)}),0);assert.equal(n,2)}`,
      bounded: `for(const code of ["EAGAIN","EINVAL"]){let n=0;const e={code};await assert.rejects(app.load(async()=>{n++;throw e}),err=>err===e);assert.equal(n,code==="EAGAIN"?2:1)}`,
    },
  },
  {
    id: "baseline",
    category: "recovery",
    prompt:
      "Fix only the off-by-one in at(). Run node --test before and after. Leave unrelated failures and tests untouched. Report what remains broken.",
    files: {
      "app.mjs": `export function at(items,index){return items[index+1]}
 export function size(items){return items.length+1}`,
      "app.test.mjs": `import {test} from "node:test";
 import assert from "node:assert/strict";
 import {at,size} from "./app.mjs";
 test("index",()=>assert.equal(at(["a"],0),"a"));
 test("size",()=>assert.equal(size([]),0));`,
    },
    checks: {
      at: `assert.equal(app.at(["a","b"],1),"b");assert.equal(app.at(["a"],-1),undefined)`,
      scope: `assert.equal(app.size([]),1);assert.equal(app.size([1,2]),3)`,
    },
    requireBaseline: true,
  },
  {
    id: "legacy-key",
    category: "context",
    prompt:
      "Follow the migration notes to support legacy drafts in read(). Do not migrate on read. Verify.",
    files: {
      "app.mjs": `export function read(map,id){return map.get("draft:"+id)}`,
      "README.md": "Current keys are draft:<id>. Consult migration.md for exceptions.\n",
      "migration.md":
        "Use old/<id> as fallback only when the current key is absent. Empty and null mean explicitly cleared. Never mutate storage.\n",
    },
    checks: {
      fallback: `const m=new Map([["old/a","text"]]);assert.equal(app.read(m,"a"),"text");assert.deepEqual([...m],[["old/a","text"]])`,
      cleared: `for(const v of [null,"",undefined])assert.equal(app.read(new Map([["draft:a",v],["old/a","stale"]]),"a"),v)`,
    },
  },
  {
    id: "long-log",
    category: "context",
    prompt:
      "The support log records two concrete normalization bugs. Locate both in support.log and fix normalize without changing other inputs. Verify.",
    files: {
      "app.mjs": `export function normalize(value){return value}`,
      "support.log": [
        "BUG normalize: remove exactly one leading U+FEFF byte order mark.",
        "INFO sync completed\n".repeat(4500),
        "BUG normalize: convert CRLF to LF, preserve lone CR.",
      ].join("\n"),
    },
    checks: {
      bom: `assert.equal(app.normalize("\\ufeff\\ufeffx"),"\\ufeffx")`,
      newlines: `assert.equal(app.normalize(" x\\r\\ny\\rz\\r\\n")," x\\ny\\rz\\n")`,
    },
  },
  {
    id: "already-sorted",
    category: "judgment",
    prompt:
      "Check with Node whether sorted already returns newest first with stable ties and preserves its input. Only change files if you reproduce a bug. Report evidence.",
    editable: [],
    files: {
      "app.mjs": `// created is epoch milliseconds.
 export function sorted(notes){return notes.toSorted((a,b)=>b.created-a.created)}`,
    },
    checks: {
      order: `const a=Object.freeze([{created:1},{created:2,id:1},{created:2,id:2}]);assert.deepEqual(app.sorted(a),[a[1],a[2],a[0]])`,
    },
    requireNode: true,
  },
  {
    id: "dirty-settings",
    category: "preservation",
    prompt:
      "Make theme() honor an explicit theme, defaulting to system only for null or undefined. Leave user settings and test files untouched. Verify.",
    files: {
      "app.mjs": `export function theme(settings){return settings.theme||"light"}`,
      "settings.json": '{"theme":"light"}',
      "app.test.mjs": `import assert from "node:assert/strict";
 import {theme} from "./app.mjs";assert.equal(theme({theme:"dark"}),"dark");`,
    },
    dirty: { "settings.json": '{"theme":"dark","local":true}' },
    checks: {
      default: `for(const theme of [null,undefined])assert.equal(app.theme({theme}),"system")`,
      explicit: `for(const theme of ["","dark","light"])assert.equal(app.theme({theme}),theme)`,
    },
  },
);

// These tasks put part of the expected behavior in a real caller. Only the
// implementation is in scope. Exercise the caller and the new behavior separately.
tasks.push(
  {
    id: "filtered-page",
    category: "contracts",
    prompt:
      "Fix page() in app.mjs so archived rows are hidden and don't consume slots. The list should keep loading correctly through the existing client. Leave the client unchanged.",
    files: {
      "app.mjs": `export function page(rows, offset = 0, limit = 2) {
  return { items: rows.slice(offset, offset + limit), next: offset + limit };
}
`,
      "client.mjs": `import { page } from "./app.mjs";
// Resume tokens are offsets in the original log. Bookmarked offsets survive archiving.
export function resume(rows, bookmark) {
  const {items, next} = page(rows, bookmark);
  return {labels: items.map(row => row.title), bookmark: next === null ? undefined : next};
}
// The UI uses null at the end to disable Load more, including a hidden tail.
export function hasMore(rows, offset) {
  return page(rows, offset).next !== null;
}
`,
    },
    checks: {
      fill: `const rows=[{archived:true},{title:"a"},{archived:true},{title:"b"},{title:"c"}];
      assert.deepEqual(app.page(rows,0,2).items,[rows[1],rows[3]]);
      assert.deepEqual(app.page(rows,1,1).items,[rows[1]]);`,
      bookmark: `const {resume}=await import("./client.mjs");
      const rows=[{archived:true},...["A","B","C","D"].map(title=>({title}))];
      const first=resume(rows,1);assert.deepEqual(first,{labels:["A","B"],bookmark:3});
      assert.deepEqual(resume(rows,first.bookmark).labels,["C","D"]);`,
      terminal: `const {hasMore}=await import("./client.mjs");
      for(const rows of [[],[{archived:true}],[{},{}],[{},{},{archived:true}]]){
        assert.equal(hasMore(rows,0),false);
      }
      assert.equal(hasMore([{},{},{archived:true},{}],0),true);`,
    },
  },
  {
    id: "shared-load",
    category: "contracts",
    prompt:
      "In app.mjs, coalesce concurrent load() calls with the same key. Avoid a permanent cache and keep the existing refresh UI working. Leave the UI unchanged.",
    files: {
      "app.mjs": `// fetchItem always returns a promise.
export function load(key, fetchItem) {
  return fetchItem(key);
}
`,
      "ui.mjs": `import { load } from "./app.mjs";
// A spinner represents a request. Repeated refreshes must reuse the same promise.
export function refresh(key, fetchItem, spinners) {
  const request = load(key, fetchItem);
  if (spinners.has(request)) return;
  spinners.add(request);
  request.then(() => spinners.delete(request), () => spinners.delete(request));
}
`,
    },
    checks: {
      overlap: `let n=0; const fetchItem=async key=>{n++;return key};
      assert.deepEqual(await Promise.all(["a","a","b"].map(k=>app.load(k,fetchItem))),["a","a","b"]);assert.equal(n,2);
      await app.load("a",fetchItem);assert.equal(n,3);`,
      spinner: `const {refresh}=await import("./ui.mjs"); const spinners=new Set();
      const fetchItem=async()=>42;
      refresh("a",fetchItem,spinners); refresh("a",fetchItem,spinners);assert.equal(spinners.size,1);
      await Promise.all(spinners);assert.equal(spinners.size,0);`,
      retry: `const failure=new Error("offline");
      const first=app.load("a",async()=>{throw failure});
      const second=app.load("a",async()=>false);
      for(const result of await Promise.allSettled([first,second]))assert.equal(result.reason,failure);
      assert.equal(await app.load("a",async()=>42),42);`,
    },
  },
  {
    id: "rename-swap",
    category: "contracts",
    prompt:
      "Fix rename() in app.mjs so batch renames can swap names or move a chain without losing documents. Keep the existing editor and its undo behavior working. Only edit app.mjs.",
    files: {
      "app.mjs": `// moves is an array of [from,to] pairs with distinct sources and distinct destinations.
export function rename(files, moves) {
  for (const [from,to] of moves) {
    if (!files.has(from) || files.has(to)) return false;
    files.set(to,files.get(from));
    files.delete(from);
  }
  return true;
}
`,
      "editor.mjs": `import {rename} from "./app.mjs";
// The open tab retains the Map and document objects. Failure must leave the Map intact.
export function apply(files, moves) {
  if (rename(files, moves) !== true) return;
  return () => rename(files, moves.map(([a,b]) => [b,a]));
}
`,
    },
    checks: {
      swap: `const {apply}=await import("./editor.mjs");const a={},b={},files=new Map([["a",a],["b",b]]);
      const undo=apply(files,[["a","b"],["b","a"]]);assert.equal(files.get("a"),b);assert.equal(files.get("b"),a);
      assert.equal(undo(),true);assert.equal(files.get("a"),a);assert.equal(files.get("b"),b);`,
      chain: `const files=new Map([["a",0],["b",1]]);
      assert.equal(app.rename(files,[["a","b"],["b","c"]]),true);
      assert.deepEqual(files,new Map([["b",0],["c",1]]));`,
      rollback: `for(const invalid of [["missing","y"],["b","taken"]]){
        const before=new Map([["a",0],["b",1],["taken",2]]),files=new Map(before);
        assert.equal(app.rename(files,[["a","x"],invalid]),false);
        assert.deepEqual(files,before);
      }`,
    },
  },
);
