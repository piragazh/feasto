import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(here, '../..');
export default {
  root: app, esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.join(app, 'src') } },
  test: { dir: here, include: ['**/*.smoke.jsx'], environment: 'jsdom', setupFiles: [path.join(here, 'setup.js')],
    testTimeout: 30000, pool: 'forks', poolOptions: { forks: { singleFork: true } }, css: false },
};
