// eslint-disable-next-line import/extensions -- the package exports this subpath without one
const { rules: airbnbStyle } = require('eslint-config-airbnb-base/rules/style');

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
    // retiring a legacy step only deletes `legacy/` folders (Helix 6 compatibility rules L1–L4).
    'no-restricted-imports': ['error', {
      patterns: [{
        group: ['**/legacy/**'],
        message: 'Only storage.js and legacy/ modules import legacy/ code.',
      }],
    }],
  },
  overrides: [
    {
      files: ['tools/apps/**/storage.js', 'tools/apps/**/legacy/**/*.js', 'test/**/legacy/**/*.js'],
      rules: { 'no-restricted-imports': 'off' },
    },
    {
      files: ['test/**/*.js'],
      env: { node: true },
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
            message: 'Only storage.js and legacy/ modules import legacy/ code.',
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
        'no-restricted-syntax': [...airbnbStyle['no-restricted-syntax'], {
          selector: ':matches(Literal[value=/da\\.live.nx2/], TemplateElement[value.raw=/da\\.live.nx2/])',
          message: 'Load nx2 through `getNx2()` (ui/shared/nx.js): nx2 is expected to become nx.',
        }],
      },
    },
  ],
};
