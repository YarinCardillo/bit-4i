// The server's small pages are client pages: what a request decided travels in the shell's JSON block.
const BLOCK = /<script type="application\/json" id="page-data">(.*?)<\/script>/s;

/** The data block of a served page; {} when the response is not such a page. */
export const pageData = (html) => JSON.parse(BLOCK.exec(html)?.[1] ?? '{}');
