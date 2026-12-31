// domutils 4 has the security fixes but no longer re-exports these helpers from
// domhandler, and no cheerio-select release works without them. Delete this, and
// its override, once cheerio ships a release on domutils 4.1 or later.
export * from 'domutils-patched';
export { hasChildren, isCDATA, isComment, isDocument, isTag, isText } from 'domhandler';
