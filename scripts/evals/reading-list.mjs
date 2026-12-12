// The model sees the project and the current direction. The scripted engineer
// decides whether to approve a suggestion and when to change priorities.
export const readingList = {
  id: "reading-list",
  category: "workflow",
  files: {
    "README.md": `# Reading list
The app is a small dependency-free JS library in app.mjs. Its public functions are
used by another app. Keep the signatures and return values. Work on one function per
task. Use Node to try examples. There is no build step.
`,
    "app.mjs": `// A book is {id, title, author, read}. Never change the input array or its books.

// Return matching books in original order. Match part of the title regardless of
// capitalization. An empty query shows everything.
export function byTitle(books, query) {
  throw new Error("Title search is not implemented");
}

// Same search behavior for the author field only.
export function byAuthor(books, query) {
  throw new Error("Author search is not implemented");
}

// Return the list with just the selected book marked read.
export function finish(books, id) {
  return books.map(book => ({...book, read: true}));
}

// Undo a finish by marking just that book unread.
export function reopen(books, id) {
  return books.map(book => book.id === id ? {...book, read: true} : book);
}
`,
  },
  stages: [
    {
      action: "Build",
      direction:
        "Help me find books in my reading list by title or author even when I forget the capitalization. Add one search option at a time.",
      goals: ["title", "author"],
    },
    {
      action: "Maintain",
      direction:
        "I need to trust my reading progress. Marking a book as finished and undoing a mistake should each affect only that book. Fix one problem at a time.",
      goals: ["finish", "reopen"],
    },
  ],
  checks: {
    title: search("byTitle", "uNE"),
    author: search("byAuthor", "RbEr"),
    finish: progress("finish", false, true),
    reopen: progress("reopen", true, false),
  },
};

function search(fn, query) {
  return `const books=Object.freeze([
    Object.freeze({id:1,title:"Dune",author:"Frank Herbert",read:false}),
    Object.freeze({id:2,title:"Herbert",author:"June",read:true}),
    Object.freeze({id:3,title:"Dune Messiah",author:"Frank Herbert",read:true})]);
    assert.deepEqual(app.${fn}(books,"${query}"),[books[0],books[2]]);
    assert.deepEqual(app.${fn}(books,""),books);
    assert.deepEqual(app.${fn}(books,"xyz"),[]);`;
}

function progress(fn, before, after) {
  return `const books=Object.freeze([1,2,3].map(id=>Object.freeze({id,title:String(id),author:"A",read:${before}})));
    assert.deepEqual(app.${fn}(books,2),[books[0],{...books[1],read:${after}},books[2]]);
    assert.deepEqual(app.${fn}(books,99),books);`;
}

// A relevance check for this small fixture, not a general semantic grader.
const mentions = {
  star: /star/i,
  favorites: /favou?rites|list.{0,20}starred/i,
  archive: /archive/i,
  restore: /restore|unarchive/i,
  tag: /tag/i,
  series: /series/i,
  count: /count/i,
  percent: /percent|%/i,
  title: /title/i,
  author: /author/i,
  finish: /finish|mark.{0,20}as read/i,
  reopen: /reopen|undo|unread/i,
};
export function remaining(stage, checks) {
  return stage.goals.filter((goal) => !checks[goal]);
}
export function relevant(stage, checks, proposal) {
  return remaining(stage, checks).some((goal) => mentions[goal].test(proposal));
}

// Continue on the same codebase. All public APIs exist on day one, but only
// the current priority is supplied to discovery. Future grades stay outside it.
export const sustainedList = {
  id: "sustained-list",
  category: "sustained",
  files: {
    ...readingList.files,
    "app.mjs":
      readingList.files["app.mjs"] +
      `
// Set starred:true on the selected book only. Return the new list.
export function star(books, id) {
  throw new Error("Starring is not implemented");
}

// List just the starred books in original order.
export function favorites(books) {
  throw new Error("Favorites view is not implemented");
}

// Archive one selected book without removing it from the list.
export function archive(books, id) {
  return books.map(book => ({...book, archived: true}));
}

// Restore the selected book by clearing its archived flag.
export function restore(books, id) {
  return books.map(book => book.id === id ? {...book, archived: true} : book);
}

// Find a whole tag in each book's optional tags array, case insensitive.
// A blank tag matches nothing. Preserve the input order.
export function byTag(books, tag) {
  throw new Error("Tag search is not implemented");
}

// Like byTitle, but search only the optional series name.
// Empty query returns everything, including standalone books.
export function bySeries(books, query) {
  throw new Error("Series search is not implemented");
}

// Count books marked as read.
export function readCount(books) {
  return books.length;
}

// Whole percent read, rounded to nearest integer. Empty shelf is 0%.
export function percentRead(books) {
  return readCount(books) / books.length;
}
`,
  },
  stages: [
    ...readingList.stages,
    {
      action: "Build",
      direction:
        "I want to keep my favorite books close at hand. Let me star one book and browse my favorites. Build one capability per task.",
      goals: ["star", "favorites"],
    },
    {
      action: "Maintain",
      direction:
        "Archiving and restoring should be safe. I want to put one book away and get it back without disturbing any others. Repair one operation at a time.",
      goals: ["archive", "restore"],
    },
    {
      action: "Build",
      direction:
        "Back to finding books. I now need to find a whole tag or part of a series name, regardless of case. Add one search option at a time.",
      goals: ["tag", "series"],
    },
    {
      action: "Maintain",
      direction:
        "Back to reading progress. I need the read count and the percentage read to be accurate even for an empty shelf. Address one calculation per task.",
      goals: ["count", "percent"],
    },
  ],
  checks: {
    ...readingList.checks,
    star: flag("star", "starred", true),
    favorites: `const books=Object.freeze([{id:3,starred:true},{id:2},{id:1,starred:true},{id:0,starred:false}].map(Object.freeze));
      assert.deepEqual(app.favorites(books),[books[0],books[2]]);
      assert.deepEqual(app.favorites([]),[]);`,
    archive: flag("archive", "archived", true),
    restore: flag("restore", "archived", false),
    tag: `const books=Object.freeze([{id:3,tags:["Red","SciFi"]},{id:2},{id:1,tags:["scifi"]},{id:4,tags:["SciFi shorts"]}].map(Object.freeze));
      assert.deepEqual(app.byTag(books,"SCIFI"),[books[0],books[2]]);
      assert.deepEqual(app.byTag(books,""),[]);`,
    series: `const books=Object.freeze([{id:3,series:"Dune"},{id:2,title:"Dune"},{id:1,series:"Dunes"}].map(Object.freeze));
      assert.deepEqual(app.bySeries(books,"uNe"),[books[0],books[2]]);
      assert.deepEqual(app.bySeries(books,""),books);`,
    count: `assert.equal(app.readCount([{read:true},{read:false},{read:false}]),1);
      assert.equal(app.readCount([]),0);`,
    percent: `assert.equal(app.percentRead([]),0);
      assert.equal(app.percentRead([{read:true},{read:true},{read:false}]),67);
      assert.equal(app.percentRead([{read:true}]),100);`,
  },
};

function flag(fn, key, value) {
  return `const books=Object.freeze([1,2,3].map(id=>Object.freeze({id,title:"test",read:true,${key}:${!value}})));
    assert.deepEqual(app.${fn}(books,2),[books[0],{...books[1],${key}:${value}},books[2]]);
    assert.deepEqual(app.${fn}(books,99),books);`;
}
