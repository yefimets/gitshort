import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';
import { scope } from './scope';

// One page at a time (PAGE=home or ide): each is one script and one stylesheet, by names the server knows.
const page = process.env.PAGE === 'ide' ? 'ide' : 'home';

const scoped: Plugin = {
  name: 'gitshort-scope',
  enforce: 'post',
  generateBundle(_, bundle) {
    for (const file of Object.values(bundle)) if (file.type === 'asset' && file.fileName.endsWith('.css')) file.source = scope(String(file.source));
  },
};

export default defineConfig({
  base: `/_/ui/${page}/`,
  publicDir: false,
  plugins: [tailwindcss(), ...(page === 'ide' ? [scoped] : [])],
  build: {
    outDir: `dist/${page}`,
    emptyOutDir: true,
    target: 'es2023',
    modulePreload: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: `src/${page}/entry.ts`,
      preserveEntrySignatures: 'strict',
      output: { entryFileNames: 'main.js', chunkFileNames: '[name]-[hash].js', assetFileNames: (a) => (a.names[0]?.endsWith('.css') ? 'main.css' : '[name]-[hash][extname]') },
    },
  },
});
