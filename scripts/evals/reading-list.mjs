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
