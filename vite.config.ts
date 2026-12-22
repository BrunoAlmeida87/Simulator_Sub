import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

// base relativa: o build funciona em qualquer subcaminho (ex.: GitHub Pages /Simulator_Sub/)
export default defineConfig({
  base: './',
  plugins: [
    react(),
    // leva o "Abrir-simulador.bat" para a versão pronta (dist e branch gh-pages): duplo clique abre o simulador no Windows
    {
      name: 'abrir-simulador-bat',
      apply: 'build',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'Abrir-simulador.bat', source: readFileSync('Abrir-simulador.bat') });
      },
    },
    // os arquivos de trabalho do Blender (.blend) ficam em public/models para os scripts de exportação, mas não são
    // usados pelo simulador: saem da versão pronta (site e executável Windows)
    {
      name: 'sem-arquivos-blender',
      apply: 'build',
      closeBundle() {
        const dir = join('dist', 'models');
        let files: string[] = [];
        try {
          files = readdirSync(dir);
        } catch {
          return;
        }
        for (const f of files) if (/\.blend\d*$/i.test(f)) rmSync(join(dir, f));
      },
    },
  ],
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          react: ['react', 'react-dom'],
        },
      },
    },
  },
  test: {
    environment: 'node',
    // worker_threads em vez de processos: com 'forks', um teste síncrono de mais de 60 s (as simulações longas, em
    // máquina carregada) fazia o Vitest acusar "Timeout calling onTaskUpdate" e o npm test falhar com tudo aprovado
    pool: 'threads',
    include: ['tests/**/*.test.ts'],
    // as validações simulam até ~30 min de operação (dezenas de milhares de passos síncronos): o limite só serve
    // para pegar um teste travado, não para medir desempenho (em máquina carregada um teste chega a ~2 min)
    testTimeout: 240000,
  },
});
