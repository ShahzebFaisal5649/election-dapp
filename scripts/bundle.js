// Builds the two self-hosted browser bundles. Commit the output.
import { build } from 'esbuild';

const shared = { bundle: true, minify: true, format: 'esm', target: 'es2022', legalComments: 'eof' };
await build({ ...shared, entryPoints: ['src/scenes.js'], outfile: 'web/js/scenes.bundle.js' });
await build({ ...shared, entryPoints: ['server/engine.js'], outfile: 'web/js/engine.bundle.js', platform: 'browser' });
console.log('web/js/*.bundle.js written');
