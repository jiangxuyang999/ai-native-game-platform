import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build, defineConfig } from 'vite';
import type { Plugin } from 'vite';

const moduleId = 'virtual:starport-runner';
const resolvedId = `\0${moduleId}`;
const webRoot = fileURLToPath(new URL('.', import.meta.url));
const entry = fileURLToPath(new URL('./src/play/runner-entry.ts', import.meta.url));
const styleFile = fileURLToPath(new URL('./src/play/runner-frame.css', import.meta.url));
const hash = (text: string) => createHash('sha256').update(text, 'utf8').digest('base64');
const lf = (text: string) => text.replace(/\r\n?/gu, '\n');

// Embed one pinned classic script. An opaque-origin frame need not import
// modules, fetch an asset, or allow 'self', a blob script, or a Vite dev client.
function fixedRunner(): Plugin {
  return {
    name: 'starport-fixed-runner',
    resolveId(id) { return id === moduleId ? resolvedId : undefined; },
    async load(id) {
      if (id !== resolvedId) return;
      const built = await build({
        configFile: false, envFile: false, publicDir: false, root: webRoot, logLevel: 'warn',
        build: {
          write: false, target: 'es2022', minify: true, sourcemap: false,
          lib: { entry, name: 'StarportCanvasRunner', formats: ['iife'] },
          rolldownOptions: { output: { codeSplitting: false } },
        },
      });
      const output = Array.isArray(built) ? built.flatMap(result => result.output) : ('output' in built ? built.output : []);
      const bundle = output[0];
      if (output.length !== 1 || !bundle || bundle.type !== 'chunk' || bundle.imports.length || bundle.dynamicImports.length) throw new Error('The Play runner must build as one self-contained classic script');
      for (const module of bundle.moduleIds) this.addWatchFile(module);
      this.addWatchFile(styleFile);
      const script = lf(bundle.code), style = lf(await readFile(styleFile, 'utf8'));
      if (/<\/script|<!--/iu.test(script) || /<\/style/iu.test(style)) throw new Error('Invalid fixed runner markup');
      return [
        `export const runnerScript = ${JSON.stringify(script)};`,
        `export const runnerScriptHash = ${JSON.stringify(hash(script))};`,
        `export const runnerStyle = ${JSON.stringify(style)};`,
        `export const runnerStyleHash = ${JSON.stringify(hash(style))};`,
      ].join('\n');
    },
  };
}

export default defineConfig({ plugins: [fixedRunner()] });
