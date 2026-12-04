import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

let projectId = '';
try {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  if (typeof parsed.projectId === 'string' && parsed.projectId !== 'remixed-project-id') {
    projectId = parsed.projectId.trim();
  }
} catch {
  // Optional fallback if firebase-applet-config.json is absent
}

await build({
  entryPoints: [path.resolve(process.cwd(), 'server/vercelHandler.ts')],
  outfile: path.resolve(process.cwd(), 'api/index.js'),
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  packages: 'external',
  sourcemap: false,
  define: {
    __EMBEDDED_FIREBASE_PROJECT_ID__: JSON.stringify(projectId),
  },
});

console.log('Built standalone Vercel API bundle at api/index.js');
