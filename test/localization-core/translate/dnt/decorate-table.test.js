/*
 * Copyright 2026 Adobe Systems Incorporated
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from 'linkedom';
import decorateTable from '../../../../tools/localization-core/translate/dnt/decorate-table.js';
import parseQuery from '../../../../tools/localization-core/translate/dnt/parse-query.js';

const document = new DOMParser().parseFromString('<html><body></body></html>', 'text/html');

function prettyPrintNode(node, indent = 0) {
  let result = '';
  const indentString = '  '.repeat(indent);

  if (node.nodeType === 3) {
    const textContent = node.textContent.trim();
    if (textContent) {
      result += `${indentString}${textContent}\n`;
    }
  } else if (node.nodeType === 1) {
    result += `${indentString}<${node.nodeName.toLowerCase()}`;
    [...node.attributes].forEach((attr) => {
      result += ` ${attr.name}="${attr.value}"`;
    });
    result += '>\n';
    [...node.childNodes].forEach((child) => {
      result += prettyPrintNode(child, indent + 1);
    });
    result += `${indentString}</${node.nodeName.toLowerCase()}>\n`;
  }

  return result;
}

function createTableCell(text) {
  const cell = document.createElement('div');
  cell.textContent = text;
  return cell;
}

function createTable(rows = 2, cols = 3) {
  const table = document.createElement('div');
  table.className = 'columns';

  for (let i = 0; i < rows; i += 1) {
    const row = document.createElement('div');
    for (let j = 0; j < cols; j += 1) {
      row.appendChild(createTableCell(`row ${i + 1} col ${j + 1}`));
    }
    table.appendChild(row);
  }

  return table;
}

describe('decorateTable', () => {
  it('should decorate entire table for if only dnt or translate is specified', () => {
    const rule = parseQuery('do not translate');
    const table = createTable();
    decorateTable(table, rule);
    const result = table.getAttribute('translate');
    assert.equal(result, 'no');
  });

  it('dnt row 2: only dnt row 2', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div translate="no">
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
    <div>
      row 2 col 3
    </div>
  </div>
</div>
`;
    let rule = parseQuery('dnt row 2');
    let table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('row 2 dnt');
    table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('row -1 dnt');
    table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('dnt row -1');
    table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('translate row 1');
    table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('translate row -2');
    table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('translate row 2: should dnt all rows except row 2', () => {
    const expected = `<div class="columns">
  <div translate="no">
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div>
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
    <div>
      row 2 col 3
    </div>
  </div>
</div>
`;
    const rule = parseQuery('translate row 2');
    const table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('translate col 2: should dnt all columns except col 2', () => {
    const expected = `<div class="columns">
  <div>
    <div translate="no">
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div translate="no">
      row 1 col 3
    </div>
  </div>
  <div>
    <div translate="no">
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
    <div translate="no">
      row 2 col 3
    </div>
  </div>
</div>
`;

    const rule = parseQuery('translate col 2');
    const table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('do not translate col 2: should dnt only col 2', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div translate="no">
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div>
    <div>
      row 2 col 1
    </div>
    <div translate="no">
      row 2 col 2
    </div>
    <div>
      row 2 col 3
    </div>
  </div>
</div>
`;

    const rule = parseQuery('do not translate col 2');
    const table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('translate col 2 if col 1 equals "row 2 col 1"', () => {
    const expected = `<div class="columns">
  <div translate="no">
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div>
    <div translate="no">
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
    <div translate="no">
      row 2 col 3
    </div>
  </div>
</div>
`;
    let rule = parseQuery('translate col 2 if col 1 equals "row 2 col 1"');
    let table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('if col 1 is "row 2 col 1" translate col 2');
    table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('dnt col 2 if col 1 equals "row 2 col 1"', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div>
    <div>
      row 2 col 1
    </div>
    <div translate="no">
      row 2 col 2
    </div>
    <div>
      row 2 col 3
    </div>
  </div>
</div>
`;
    let rule = parseQuery('dnt col 2 if col 1 equals "row 2 col 1"');
    let table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('if col 1 equals "row 2 col 1" dnt col 2');
    table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('dnt col 2 if col 1 equals "not there", "row 2 col 1"');
    table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('dnt col 2 if col 1 equals "not there" "row 2 col 1"', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div>
    <div>
      row 2 col 1
    </div>
    <div translate="no">
      row 2 col 2
    </div>
    <div>
      row 2 col 3
    </div>
  </div>
</div>
`;
    let rule = parseQuery('dnt col 2 if col 1 equals "row 2 col 1"');
    let table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('if col 1 equals "row 2 col 1" dnt col 2');
    table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('row 2-4 if column 1 startswith "row 2" dnt col 3', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div>
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
    <div translate="no">
      row 2 col 3
    </div>
  </div>
  <div>
    <div>
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
    <div translate="no">
      row 3 col 3
    </div>
  </div>
  <div>
    <div>
      no label
    </div>
    <div>
      row 4 col 2
    </div>
    <div>
      row 4 col 3
    </div>
  </div>
  <div>
    <div>
      row 5 col 1
    </div>
    <div>
      row 5 col 2
    </div>
    <div>
      row 5 col 3
    </div>
  </div>
</div>
`;
    let rule = parseQuery('row 2-4 if column 1 startswith "row " dnt col 3');
    let table = createTable(5, 3);
    table.children[3].firstElementChild.textContent = 'no label';
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('row 2-4 dnt col 3 if column 1 startswith "row"');
    table = createTable(5, 3);
    table.children[3].firstElementChild.textContent = 'no label';
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('row 2-4 if column 1 startswith "row" dnt col 3', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div>
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
    <div translate="no">
      row 2 col 3
    </div>
  </div>
  <div>
    <div>
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
    <div translate="no">
      row 3 col 3
    </div>
  </div>
  <div>
    <div>
      row 4 col 1
    </div>
    <div>
      row 4 col 2
    </div>
    <div translate="no">
      row 4 col 3
    </div>
  </div>
  <div>
    <div>
      row 5 col 1
    </div>
    <div>
      row 5 col 2
    </div>
    <div>
      row 5 col 3
    </div>
  </div>
</div>
`;
    let rule = parseQuery('row 2-4 if column 1 startswith "row" dnt col 3');
    let table = createTable(5, 3);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('row 2-4 dnt col 3 if column 1 startswith "row"');
    table = createTable(5, 3);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('row 2-4 if column 1 startswith "row" translate col 3', () => {
    const expected = `<div class="columns">
  <div translate="no">
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div>
    <div translate="no">
      row 2 col 1
    </div>
    <div translate="no">
      row 2 col 2
    </div>
    <div>
      row 2 col 3
    </div>
  </div>
  <div>
    <div translate="no">
      row 3 col 1
    </div>
    <div translate="no">
      row 3 col 2
    </div>
    <div>
      row 3 col 3
    </div>
  </div>
  <div>
    <div translate="no">
      row 4 col 1
    </div>
    <div translate="no">
      row 4 col 2
    </div>
    <div>
      row 4 col 3
    </div>
  </div>
  <div translate="no">
    <div>
      row 5 col 1
    </div>
    <div>
      row 5 col 2
    </div>
    <div>
      row 5 col 3
    </div>
  </div>
</div>
`;
    let rule = parseQuery('row 2-4 if column 1 startswith "row" translate col 3');
    let table = createTable(5, 3);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('row 2-4 translate col 3 if column 1 startswith "row"');
    table = createTable(5, 3);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('row 2-4 if column 1 startswith "row 3" translate col 3', () => {
    const expected = `<div class="columns">
  <div translate="no">
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div translate="no">
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
    <div>
      row 2 col 3
    </div>
  </div>
  <div>
    <div translate="no">
      row 3 col 1
    </div>
    <div translate="no">
      row 3 col 2
    </div>
    <div>
      row 3 col 3
    </div>
  </div>
  <div translate="no">
    <div>
      row 4 col 1
    </div>
    <div>
      row 4 col 2
    </div>
    <div>
      row 4 col 3
    </div>
  </div>
  <div translate="no">
    <div>
      row 5 col 1
    </div>
    <div>
      row 5 col 2
    </div>
    <div>
      row 5 col 3
    </div>
  </div>
</div>
`;
    let rule = parseQuery('row 2-4 if column 1 startswith "row 3" translate col 3');
    let table = createTable(5, 3);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('row 2-4 translate col 3 if column 1 startswith "row 3"');
    table = createTable(5, 3);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('multiple conditions', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div translate="no">
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
    <div>
      row 2 col 3
    </div>
  </div>
</div>
`;
    const rule = parseQuery('dnt row 2');
    const table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('translate by itself', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div>
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
    <div>
      row 2 col 3
    </div>
  </div>
</div>
`;
    const rule = parseQuery('translate');
    const table = createTable();
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('target specific cells to dnt', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div>
    <div>
      row 2 col 1
    </div>
    <div translate="no">
      row 2 col 2
    </div>
    <div>
      row 2 col 3
    </div>
  </div>
  <div>
    <div translate="no">
      row 3 col 1
    </div>
    <div translate="no">
      row 3 col 2
    </div>
    <div>
      row 3 col 3
    </div>
  </div>
</div>
`;
    let rule = parseQuery('dnt row 2-3 col 2 row 3 col 1');
    let table = createTable(3, 3);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('row 2-3 col 2 row 3 col 1 dnt');
    table = createTable(3, 3);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('if any col equals "Dark Alley" or "DA" then dnt that row', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div translate="no">
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
    <div>
      row 2 col 3
    </div>
  </div>
  <div translate="no">
    <div>
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
    <div>
      row 3 col 3
    </div>
  </div>
</div>
`;
    const rule = parseQuery('if any col equals "row 2 col 3" or "row 3 col 1" then dnt that row');
    const table = createTable(3, 3);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('target specific cells to translate', () => {
    const expected = `<div class="columns">
  <div translate="no">
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div>
    <div translate="no">
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
    <div translate="no">
      row 2 col 3
    </div>
  </div>
  <div>
    <div>
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
    <div translate="no">
      row 3 col 3
    </div>
  </div>
</div>
`;
    let rule = parseQuery('translate row 2-3 col 2 row 3 col 1');
    let table = createTable(3, 3);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('row 2-3 col 2 row 3 col 1 translate');
    table = createTable(3, 3);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('negative index: translate col -3 if col 1 equals "row 2 col 1"', () => {
    const expected = `<div class="columns">
  <div translate="no">
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
    <div>
      row 1 col 4
    </div>
  </div>
  <div>
    <div translate="no">
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
    <div translate="no">
      row 2 col 3
    </div>
    <div translate="no">
      row 2 col 4
    </div>
  </div>
  <div translate="no">
    <div>
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
    <div>
      row 3 col 3
    </div>
    <div>
      row 3 col 4
    </div>
  </div>
</div>
`;
    const rule = parseQuery('translate col -3 if col 1 equals "row 2 col 1"');
    const table = createTable(3, 4);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('negative index and target: translate col -1 if col -4 equals "row 2 col 1"', () => {
    const expected = `<div class="columns">
  <div translate="no">
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
    <div>
      row 1 col 4
    </div>
  </div>
  <div>
    <div translate="no">
      row 2 col 1
    </div>
    <div translate="no">
      row 2 col 2
    </div>
    <div translate="no">
      row 2 col 3
    </div>
    <div>
      row 2 col 4
    </div>
  </div>
  <div translate="no">
    <div>
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
    <div>
      row 3 col 3
    </div>
    <div>
      row 3 col 4
    </div>
  </div>
</div>
`;
    const rule = parseQuery('translate col -1 if col -4 equals "row 2 col 1"');
    const table = createTable(3, 4);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('negative index: translate col -2 if col 1 equals "row 2 col 1"', () => {
    const expected = `<div class="columns">
  <div translate="no">
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
    <div>
      row 1 col 4
    </div>
  </div>
  <div>
    <div translate="no">
      row 2 col 1
    </div>
    <div translate="no">
      row 2 col 2
    </div>
    <div translate="no">
      row 2 col 3
    </div>
    <div>
      row 2 col 4
    </div>
  </div>
  <div translate="no">
    <div>
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
    <div>
      row 3 col 3
    </div>
    <div>
      row 3 col 4
    </div>
  </div>
</div>
`;
    const rule = parseQuery('translate col -1 if col -4 equals "row 2 col 1"');
    const table = createTable(3, 4);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('row 1 3 if any col beginswith "row 1 col 2" then dnt that cell', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div translate="no">
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
    <div>
      row 1 col 4
    </div>
  </div>
  <div>
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
    <div>
      row 2 col 3
    </div>
    <div>
      row 2 col 4
    </div>
  </div>
  <div>
    <div>
      row 3 col 1
    </div>
    <div translate="no">
      row 3 col 2
    </div>
    <div>
      row 3 col 3
    </div>
    <div>
      row 3 col 4
    </div>
  </div>
</div>
`;
    const rule = parseQuery('row 1 3 if any col contains "col 2" then dnt that cell');
    const table = createTable(3, 4);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('if any col hasEl "picture" then dnt that cell', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div>
    <div translate="no">
      <picture src="picture.png">
      </picture>
    </div>
    <div>
      row 2 col 2
    </div>
    <div>
      row 2 col 3
    </div>
  </div>
  <div>
    <div>
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
    <div>
      row 3 col 3
    </div>
  </div>
</div>
`;
    const rule = parseQuery('if any col hasEl "picture" then dnt that cell');
    const table = createTable(3, 3);
    table.children[1].firstElementChild.innerHTML = '<picture src="picture.png">';
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('dnt row -2 if any column hasElement "picture"', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div translate="no">
    <div>
      <picture src="picture.png">
      </picture>
    </div>
    <div>
      row 2 col 2
    </div>
    <div>
      row 2 col 3
    </div>
  </div>
  <div>
    <div>
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
    <div>
      row 3 col 3
    </div>
  </div>
</div>
`;
    let rule = parseQuery('row -2 dnt if any col hasElement "picture"');
    let table = createTable(3, 3);
    table.children[1].firstElementChild.innerHTML = '<picture src="picture.png">';
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('dnt row -2 if any col hasElement "picture"');
    table = createTable(3, 3);
    table.children[1].firstElementChild.innerHTML = '<picture src="picture.png">';
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('if any col hasElement "picture" dnt row -2 ');
    table = createTable(3, 3);
    table.children[1].firstElementChild.innerHTML = '<picture src="picture.png">';
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('negated query', () => {
    const expected = `<div class="columns">
  <div>
    <div translate="no">
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
  </div>
  <div translate="no">
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
  </div>
  <div>
    <div translate="no">
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
  </div>
</div>
`;
    let rule = parseQuery('dnt col 2 unless col 1 is "row 3 col 1" or "row 1 col 1"');
    let table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('dnt col 2 if col 1 is not "row 3 col 1" or "row 1 col 1"');
    table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('translate col 2 if col 1 is "row 3 col 1" or "row 1 col 1"');
    table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('negated query with row specifier', () => {
    const expected = `<div class="columns">
  <div translate="no">
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
  </div>
  <div translate="no">
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
  </div>
  <div>
    <div translate="no">
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
  </div>
</div>
`;
    let rule = parseQuery('row 3 dnt col 2 unless col 1 is "row 3 col 1" or "row 1 col 1"');
    let table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('row 3 dnt col 2 if col 1 is not "row 3 col 1" or "row 1 col 1"');
    table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('row 3 translate col 2 if col 1 is "row 3 col 1" or "row 1 col 1"');
    table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('dnt row 2 if col 1 is "row 3 col 1" or "row 2 col 1"', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
  </div>
  <div translate="no">
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
  </div>
  <div>
    <div>
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
  </div>
</div>
`;
    const rule = parseQuery('dnt row 2 if col 1 is "row 3 col 1" or "row 2 col 1"');
    const table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('dnt row 2 if col 1 is "row 3 col 1" or "row 2 col 1"', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
  </div>
  <div translate="no">
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
  </div>
  <div>
    <div>
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
  </div>
</div>
`;
    const rule = parseQuery('dnt row 2 if col 1 is "row 3 col 1" or "row 2 col 1"');
    const table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('dnt row 2 if col 1 is "row 3 col 1" or "row 2 col 1"', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
  </div>
  <div>
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
  </div>
  <div>
    <div translate="no">
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
  </div>
</div>
`;
    let rule = parseQuery('row 3 if col 1 startswith "row" then dnt that cell');
    let table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('row 3 dnt the cell if col 1 startswith "row"');
    table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('if cell startswith "row 3 col 1" then dnt', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
  </div>
  <div>
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
  </div>
  <div>
    <div translate="no">
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
  </div>
</div>
`;
    let rule = parseQuery('if cell startswith "row 3 col 1" then dnt');
    let table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);

    rule = parseQuery('row 3 if cell startswith "row 3 col 1" then dnt');
    table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('if cell contains "2" then dnt', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div translate="no">
      row 1 col 2
    </div>
  </div>
  <div translate="no">
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
  </div>
  <div>
    <div>
      row 3 col 1
    </div>
    <div translate="no">
      row 3 col 2
    </div>
  </div>
</div>
`;
    const rule = parseQuery('if cell contains "2" then dnt');
    const table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('dnt cell if col 1 startswith "row"', () => {
    const expected = `<div class="columns">
  <div>
    <div translate="no">
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
  </div>
  <div>
    <div translate="no">
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
  </div>
  <div>
    <div translate="no">
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
  </div>
</div>
`;
    const rule = parseQuery('dnt cell if col 1 startswith "row"');
    const table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('dnt row -2', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
  </div>
  <div translate="no">
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
  </div>
  <div>
    <div>
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
  </div>
</div>
`;
    const rule = parseQuery('dnt row -2');
    const table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('dnt col -1', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div translate="no">
      row 1 col 2
    </div>
  </div>
  <div>
    <div>
      row 2 col 1
    </div>
    <div translate="no">
      row 2 col 2
    </div>
  </div>
  <div>
    <div>
      row 3 col 1
    </div>
    <div translate="no">
      row 3 col 2
    </div>
  </div>
</div>
`;
    const rule = parseQuery('dnt col -1');
    const table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });

  it('translate col -1', () => {
    const expected = `<div class="columns">
  <div>
    <div translate="no">
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
  </div>
  <div>
    <div translate="no">
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
  </div>
  <div>
    <div translate="no">
      row 3 col 1
    </div>
    <div>
      row 3 col 2
    </div>
  </div>
</div>
`;
    const rule = parseQuery('translate col -1');
    const table = createTable(3, 2);
    decorateTable(table, rule);
    assert.equal(prettyPrintNode(table), expected);
  });
});

describe('multiple rules', () => {
  // NOTE: Only the dnt directive is supported when using multiple rules
  // Each rule is applied in order, and the dnt marked cells are cumulative
  it('can additively apply dnt rules', () => {
    const expected = `<div class="columns">
  <div>
    <div>
      row 1 col 1
    </div>
    <div>
      row 1 col 2
    </div>
    <div>
      row 1 col 3
    </div>
  </div>
  <div translate="no">
    <div>
      row 2 col 1
    </div>
    <div>
      row 2 col 2
    </div>
    <div>
      row 2 col 3
    </div>
  </div>
  <div>
    <div translate="no">
      row 3 col 1
    </div>
    <div translate="no">
      row 3 col 2
    </div>
    <div>
      row 3 col 3
    </div>
  </div>
</div>
`;
    let rule = parseQuery('dnt row 2');
    const table = createTable(3, 3);
    decorateTable(table, rule);
    rule = parseQuery('dnt row 3 col 2');
    decorateTable(table, rule);
    rule = parseQuery('row 3 dnt col 3 if col 1 equals "not there"');
    decorateTable(table, rule);
    rule = parseQuery('dnt row 3 col 1 if col 1 equals "row 3 col 1"');
    decorateTable(table, rule);

    assert.equal(prettyPrintNode(table), expected);
  });
});
