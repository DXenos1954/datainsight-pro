import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  build: {
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('xlsx')) return 'excel-vendor';
          if (id.includes('recharts') || id.includes('d3-')) return 'charts-vendor';
          if (
            id.includes('pptxgenjs') ||
            id.includes('docx') ||
            id.includes('jspdf') ||
            id.includes('html-to-image') ||
            id.includes('jszip')
          ) {
            return 'docs-vendor';
          }
          if (id.includes('lucide-react') || id.includes('motion') || id.includes('@dnd-kit')) {
            return 'ui-vendor';
          }
          if (id.includes('react')) return 'react-vendor';
        },
      },
    },
  },
  server: {
    // HMR is disabled in AI Studio via DISABLE_HMR env var.
    // Do not modify—file watching is disabled to prevent flickering during agent edits.
    hmr: process.env.DISABLE_HMR !== 'true',
  },
});
