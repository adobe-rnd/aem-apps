import * as Y from 'yjs';
import { aem2doc, doc2aem } from '@adobe/da-parser';

export { default as DaMerge } from '@adobe/da-merge';

export function canonicalize(html) {
  const ydoc = new Y.Doc();
  aem2doc(html, ydoc);
  return doc2aem(ydoc);
}
