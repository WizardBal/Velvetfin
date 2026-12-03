import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import sonar from 'eslint-plugin-sonarjs';
import unicorn from 'eslint-plugin-unicorn';
import security from 'eslint-plugin-security';
import compat from 'eslint-plugin-compat';
import jsdoc from 'eslint-plugin-jsdoc';

const browserSources = ['plugin/src/Jellyfin.Plugin.Velvetfin/Assets/*.js',
    'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/**/*.{js,ts}', 'tools/quality-fixtures/**/*.{js,ts}'];

export default [
    { ignores: ['**/node_modules/**', '**/bin/**', '**/obj/**', '**/.test-results/**'] },
    {
        files: browserSources,
        languageOptions: { ecmaVersion: 2022, globals: globals.browser },
        plugins: { sonarjs: sonar, unicorn, security, compat, jsdoc },
        rules: {
            ...js.configs.recommended.rules,
            ...security.configs.recommended.rules,
            ...sonar.configs.recommended.rules,
            ...jsdoc.configs['flat/recommended'].rules,
            'sonarjs/cognitive-complexity': ['error', 15],
            'max-lines': ['error', { max: 400, skipBlankLines: false, skipComments: false }],
            'max-lines-per-function': ['error', { max: 60, IIFEs: true }],
            'unicorn/no-useless-undefined': 'error',
            'compat/compat': 'error',
            'no-restricted-properties': ['error',
                { property: 'innerHTML', message: 'Use safe DOM construction.' },
                { property: 'outerHTML', message: 'Use safe DOM construction.' },
                { property: 'insertAdjacentHTML', message: 'Use safe DOM construction.' }],
            'no-restricted-syntax': ['error',
                { selector: 'CallExpression[callee.name=/^set(Timeout|Interval)$/]', message: 'Use the scheduler.' },
                { selector: 'CallExpression[callee.property.name=/^set(Timeout|Interval)$/]', message: 'Use the scheduler.' },
                { selector: 'CallExpression[callee.property.value=/^set(Timeout|Interval)$/]', message: 'Use the scheduler.' }]
        }
    },
    {
        files: ['**/*.ts'],
        languageOptions: { parser: tseslint.parser, parserOptions: { projectService: true } },
        plugins: { '@typescript-eslint': tseslint.plugin },
        rules: { ...tseslint.configs.recommendedTypeChecked.reduce((out, config) => ({ ...out, ...config.rules }), {}),
            '@typescript-eslint/no-floating-promises': 'error',
            'jsdoc/require-param-type': 'off',
            'jsdoc/require-returns-type': 'off' }
    },
    { files: ['plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/core/{scheduler,deferred-job}.ts'],
        rules: { 'no-restricted-syntax': 'off' } }
];
