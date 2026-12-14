import * as Y from 'yjs';
import { aem2doc, doc2aem } from '@adobe/da-parser';
import MergeEngine from '@adobe/da-merge';

const canonicalize = (html) => {
  const ydoc = new Y.Doc();
  aem2doc(html, ydoc);
  return doc2aem(ydoc);
};

export function createMerge(env = globalThis) {
  return new MergeEngine(
    { DOMParser: env.DOMParser, Node: env.Node, document: env.document },
    { canonicalize },
  );
}
