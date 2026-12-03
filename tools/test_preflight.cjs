'use strict';
const fs = require('node:fs'), path = require('node:path');
const dependencyPrefixes = ['node_modules', path.join('tools', 'test-deps', 'node_modules')];
const isDependency = (root, file) => dependencyPrefixes.some(directory => path.relative(root, file).startsWith(directory + path.sep));
function missingInputs(root, missing) {
 const issues = [];
 const deps = missing.filter(file => isDependency(root, file));
 const runtime = missing.filter(file => {
  const [output, runtimeFolder] = path.relative(root, file).split(path.sep);
  return output === '.test-results' && /^rig-runtime-12\.[0-4](?:-full)?$/.test(runtimeFolder);
 });
 const other = missing.filter(file => !deps.includes(file) && !runtime.includes(file));
 if (deps.length) issues.push('Missing test dependencies: ' + deps.map(f => path.relative(root, f)).join(', ') + '. Run tools/bootstrap.ps1 (Windows) or tools/bootstrap.sh (Linux).');
 if (runtime.length) issues.push('Missing Jellyfin rig web inputs: ' + runtime.map(f => path.relative(root, f)).join(', ') + '. Run bootstrap with VELVETFIN_RIG_FIXTURES set to a prepared checkout’s .test-results directory, or restore the matching verified web files. See docs/test-bootstrap.md.');
 if (other.length) issues.push('Missing gate inputs: ' + other.map(f => path.relative(root, f)).join(', ') + '. Restore the checkout inputs.');
 return issues;
}
function inspect(root, files = [], engines = []) {
 const missing = files.filter(file => { try { return !fs.statSync(file).isFile(); } catch { return true; } });
 const issues = missingInputs(root, missing);
 if (engines.length && !missing.some(file => isDependency(root, file))) {
  try {
   process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
   const playwright = require(path.join(root, 'tools/test-deps/node_modules/playwright'));
   for (const engine of engines) if (!fs.existsSync(playwright[engine].executablePath())) issues.push('Missing Playwright ' + engine + ' browser. Run tools/bootstrap.ps1 (Windows) or tools/bootstrap.sh (Linux).');
  } catch (error) { issues.push('Playwright dependency is missing or incomplete (' + error.message + '). Run tools/bootstrap.ps1 (Windows) or tools/bootstrap.sh (Linux).'); }
 }
 return issues;
}
function requireComplete(issues) {
 if (issues.length) { const error = Error('Test setup incomplete:\n' + issues.join('\n')); error.code = 'SETUP_INCOMPLETE'; throw error; }
}
function requireSetup(root, files, engines) {
 requireComplete(inspect(root, files, engines));
}
function requireDirectories(root, directories) {
 const missing = directories.filter(directory => { try { return !fs.statSync(directory).isDirectory(); } catch { return true; } });
 requireComplete(missingInputs(root, missing));
}
module.exports = { inspect, requireSetup, requireDirectories };
