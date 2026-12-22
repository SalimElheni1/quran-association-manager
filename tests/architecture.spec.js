// Which way the main process's modules may depend on each other. Reads the source files only.
// 'node:fs' and not 'fs', which jest.config.js replaces with a mock.
const fs = require('node:fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const listFiles = (dir) =>
  fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(file);
    return entry.name.endsWith('.js') ? [file] : [];
  });

const files = [...listFiles('src/main'), ...listFiles('src/db')];

// Every relative require, at the top of a file or inside a function.
const importsOf = (file) =>
  [...fs.readFileSync(path.join(ROOT, file), 'utf8').matchAll(/require\('(\.[^']+)'\)/g)]
    .map(([, target]) => path.posix.join(path.posix.dirname(file), target))
    .map((target) => [target, `${target}.js`, `${target}/index.js`].find((f) => files.includes(f)))
    .filter(Boolean);

const graph = new Map(files.map((file) => [file, importsOf(file)]));

function findLoops() {
  const loops = [];
  const done = new Set();
  const visit = (file, trail) => {
    if (trail.includes(file)) {
      loops.push([...trail.slice(trail.indexOf(file)), file].join(' -> '));
      return;
    }
    if (done.has(file)) return;
    graph.get(file).forEach((next) => visit(next, [...trail, file]));
    done.add(file);
  };
  files.forEach((file) => visit(file, []));
  return loops;
}

const importers = (from, to) =>
  files.filter(from).flatMap((file) =>
    graph
      .get(file)
      .filter(to)
      .map((target) => `${file} -> ${target}`),
  );

const isHandler = (file) => file.startsWith('src/main/handlers/');

describe('dependencies between the main process modules', () => {
  it('reads the imports', () => {
    expect(graph.get('src/main/index.js')).toContain('src/main/handlers/studentFeeHandlers.js');
  });

  it('has no import loop', () => {
    expect(findLoops()).toEqual([]);
  });

  it('only index.js and other handlers import an IPC handler', () => {
    const notWiring = (file) => file !== 'src/main/index.js' && !isHandler(file);
    expect(importers(notWiring, isHandler)).toEqual([]);
  });

  it('the fee rules need no database', () => {
    const rules = (file) => file === 'src/main/services/fees/feeRules.js';
    expect(importers(rules, (file) => file.startsWith('src/db/'))).toEqual([]);
  });
});
