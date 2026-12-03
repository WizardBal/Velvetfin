import { readFile } from 'node:fs/promises';
import { globSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import stylelint from 'stylelint';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assets = 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets';
const source = 'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src';
const files = patterns => [...new Set(patterns.flatMap(pattern => globSync(pattern, { cwd: root })
    .map(file => file.replaceAll('\\', '/'))))].sort();
const relative = file => path.relative(root, file).replaceAll('\\', '/');
const generated = new Set(['boot.js', 'customize.js', 'details.js', 'repairs.js', 'browse.js', 'services.js', 'preview.js', 'sidebar.js', 'velvetfin.js', 'home.css', 'theme-core.css', 'browse.css', 'customize.css', 'sidebar.css', 'details.css', 'dashboard.css'].map(name => `${assets}/${name}`));
const sources = patterns => files(patterns).filter(file => !generated.has(file));
export const sourceFiles = () => sources([`${assets}/*.js`, `${assets}/*.css`, `${source}/**/*.js`, `${source}/**/*.ts`, `${source}/**/*.css`]);
async function fingerprint() {
    const inputs = [...sourceFiles(), 'package.json', 'package-lock.json', 'eslint.config.js', 'stylelint.config.js', 'tsconfig.json', 'tools/build-web.mjs', 'tools/quality-ratchet.mjs', 'tools/stylelint-important.mjs'];
    return Object.fromEntries(await Promise.all(inputs.map(async name => [name, createHash('sha256').update(await readFile(path.join(root, name))).digest('hex')])));
}

export function add(counts, file, rule) {
    if (!rule) throw new Error(`Unattributed lint or parsing error in ${file}; fix before proceeding`);
    (counts[file] ??= {})[rule] = (counts[file][rule] ?? 0) + 1;
}

export async function collect(kind) {
    const counts = {};
    if (kind === 'eslint') {
        const paths = sources([`${assets}/*.js`, `${source}/**/*.js`, `${source}/**/*.ts`]);
        if (!paths.length) throw new Error('No JavaScript or TypeScript production sources found');
        const lint = new ESLint({ cwd: root });
        for (const result of await lint.lintFiles(paths)) {
            for (const message of result.messages) add(counts, relative(result.filePath), message.ruleId);
        }
    } else if (kind === 'stylelint') {
        const paths = sources([`${assets}/*.css`, `${source}/**/*.css`]);
        if (!paths.length) throw new Error('No CSS production sources found');
        // A suppression directive in a stylesheet must not bypass the gate.
        const results = await stylelint.lint({ cwd: root, files: paths, ignoreDisables: true });
        for (const result of results.results) {
            if (result.parseErrors?.length || result.invalidOptionWarnings?.length) throw new Error(`Stylelint failed for ${result.source}`);
            for (const warning of result.warnings) {
                if (warning.rule === 'CssSyntaxError') throw new Error(`CSS syntax error in ${result.source}: ${warning.text}`);
                add(counts, relative(result.source), warning.rule);
            }
        }
    } else throw new Error(`Unknown linter: ${kind}`);
    return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))
        .map(([file, rules]) => [file, Object.fromEntries(Object.entries(rules).sort(([a], [b]) => a.localeCompare(b)))]));
}

async function main(command) {
    if (!['eslint', 'stylelint'].includes(command)) throw new Error('Expected eslint or stylelint');
    const before = await fingerprint();
    const actual = await collect(command);
    if (JSON.stringify(before) !== JSON.stringify(await fingerprint())) throw new Error('Lint inputs changed during lint');
    const findings = Object.entries(actual).flatMap(([file, rules]) =>
        Object.entries(rules).map(([rule, count]) => `${file}: ${rule}: ${count}`));
    if (findings.length) throw new Error(`${command} findings:\n${findings.join('\n')}`);
    console.log(`${command}: zero findings`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
}
