// eslint-disable-next-line import/extensions -- the package exports this subpath without one
const { rules: airbnbStyle } = require('eslint-config-airbnb-base/rules/style');

const LEGACY_MESSAGE = 'Only storage.js and legacy/ modules import legacy/ code.';
// `no-restricted-imports` does not check a dynamic `import()`. `\x2F` is `/`, which esquery does
// not take in a regex.
const LEGACY_DYNAMIC_IMPORT = {
  selector: [
    'ImportExpression > Literal.source[value=/(^|\\x2F)legacy\\x2F/]',
    'ImportExpression > TemplateLiteral.source > TemplateElement[value.raw=/(^|\\x2F)legacy\\x2F/]',
  ].join(', '),
  message: LEGACY_MESSAGE,
};

module.exports = {
  root: true,
  extends: 'airbnb-base',
  env: {
    browser: true,
  },
  parser: '@babel/eslint-parser',
  parserOptions: {
    allowImportExportEverywhere: true,
    sourceType: 'module',
    requireConfigFile: false,
  },
  rules: {
    'import/extensions': ['error', { js: 'always' }], // require js file extensions in imports
    'linebreak-style': ['error', 'unix'], // enforce unix linebreaks
    'no-param-reassign': [2, { props: false }], // allow modifying properties of param
    'import/no-cycle': 0, // Allow modules to use each other
    // Only the storage switch (storage.js) and other legacy modules import legacy code, so that
    // retiring a legacy step only deletes `legacy/` folders (see the TODO in adapters/storage.js).
    'no-restricted-imports': ['error', {
      patterns: [{
        group: ['**/legacy/**'],
        message: LEGACY_MESSAGE,
      }],
    }],
    'no-restricted-syntax': [...airbnbStyle['no-restricted-syntax'], LEGACY_DYNAMIC_IMPORT],
  },
  overrides: [
    {
      files: ['tools/apps/**/storage.js', 'tools/apps/**/legacy/**/*.js', 'test/**/legacy/**/*.js'],
      rules: {
        'no-restricted-imports': 'off',
        'no-restricted-syntax': airbnbStyle['no-restricted-syntax'],
      },
    },
    {
      files: ['test/**/*.js'],
      env: { node: true },
      rules: {
        'import/extensions': ['error', { js: 'always', mjs: 'always' }],
      },
    },
    {
      files: ['tools/apps/schema-editor/core/**/*.js'],
      env: { browser: false, 'shared-node-browser': true },
      rules: {
        'import/no-restricted-paths': ['error', {
          basePath: __dirname,
          zones: [{
            target: './tools/apps/schema-editor/core',
            from: './',
            // The bundled SC SDK is pure too, and the single source of truth for validation.
            except: ['./tools/apps/schema-editor/core', './tools/deps/da-sc-sdk/dist'],
            message: 'Schema editor core is pure: it only imports other core modules and the SC SDK.',
          }],
        }],
        'no-restricted-imports': ['error', {
          patterns: [{
            group: ['**/legacy/**'],
            message: LEGACY_MESSAGE,
          }, {
            group: ['*:*'],
            message: 'Schema editor core is pure: it does not load modules from the network.',
          }],
        }],
      },
    },
    {
      // Lit elements: `_` marks private members and reactive state.
      files: ['tools/apps/schema-editor/*.js', 'tools/apps/schema-editor/ui/**/*.js'],
      rules: {
        'no-underscore-dangle': 'off',
        'import/no-unresolved': ['error', { ignore: ['^da-lit$', '^https://'] }],
        'import/prefer-default-export': 'off',
        'class-methods-use-this': 'off',
        'no-restricted-syntax': [...airbnbStyle['no-restricted-syntax'], LEGACY_DYNAMIC_IMPORT, {
          selector: ':matches(Literal[value=/da\\.live.nx2/], TemplateElement[value.raw=/da\\.live.nx2/])',
          message: 'Load nx2 through `getNx2()` (ui/shared/nx.js): nx2 is expected to become nx.',
        }],
      },
    },
    {
      files: ['tools/apps/sc-studio/core/**/*.js'],
      env: { browser: false, 'shared-node-browser': true },
      rules: {
        'import/no-restricted-paths': ['error', {
          basePath: __dirname,
          zones: [{
            target: './tools/apps/sc-studio/core',
            from: './',
            // The bundled SC SDK is pure too, and the single source of truth for validation.
            except: ['./tools/apps/sc-studio/core', './tools/deps/da-sc-sdk/dist'],
            message: 'SC Studio core is pure: it only imports other core modules and the SC SDK.',
          }],
        }],
        'no-restricted-imports': ['error', {
          patterns: [{
            group: ['**/legacy/**'],
            message: LEGACY_MESSAGE,
          }, {
            group: ['*:*'],
            message: 'SC Studio core is pure: it does not load modules from the network.',
          }],
        }],
      },
    },
    {
      // Lit elements: `_` marks private members and reactive state.
      files: ['tools/apps/sc-studio/*.js', 'tools/apps/sc-studio/ui/**/*.js'],
      rules: {
        'no-underscore-dangle': 'off',
        'import/no-unresolved': ['error', { ignore: ['^da-lit$', '^https://'] }],
        'import/prefer-default-export': 'off',
        'class-methods-use-this': 'off',
        'no-restricted-syntax': [...airbnbStyle['no-restricted-syntax'], LEGACY_DYNAMIC_IMPORT, {
          selector: ':matches(Literal[value=/da\\.live.nx2/], TemplateElement[value.raw=/da\\.live.nx2/])',
          message: 'Load nx2 through `getNx2()` (ui/shared/nx.js): nx2 is expected to become nx.',
        }],
      },
    },
  ],
};
