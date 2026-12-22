/**
 * Comprime com meshopt os GLB da galeria/navios exportados pelo Blender (export_blender.py), sem simplificar a
 * geometria: dedup + weld + prune + EXT_meshopt_compression (posições quantizadas, erro < 1 mm num navio de 110 m).
 * Atualiza public/models/manifest.json (bytes e "optimized") para o teste tests/modelAssets.test.ts.
 *
 * Rodar depois de exportar de novo um modelo grande:  node scripts/assets/otimizar_galeria.mjs carga.glb
 * Quem carrega estes arquivos precisa de setMeshoptDecoder (ImportedShips.ts, ModelsScreen.tsx).
 */
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const models = fileURLToPath(new URL('../../public/models/', import.meta.url));
const manifestPath = models + 'manifest.json';
const files = process.argv.slice(2);
if (!files.length) {
  console.error('Uso: node scripts/assets/otimizar_galeria.mjs <arquivo.glb> [...]');
  process.exit(1);
}

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

for (const file of files) {
  const entry = manifest.assets.find((a) => a.file === file);
  if (!entry) throw new Error(`${file} não está em manifest.json`);
  const path = models + file;
  const before = statSync(path).size;
  const doc = await io.read(path);
  if (
    doc
      .getRoot()
      .listExtensionsUsed()
      .some((e) => e.extensionName === 'EXT_meshopt_compression')
  ) {
    console.log(`${file}: já otimizado`);
    continue;
  }
  await doc.transform(dedup(), weld(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await io.write(path, doc);
  entry.bytes = statSync(path).size;
  entry.optimized = 'meshopt';
  console.log(`${file}: ${(before / 1048576).toFixed(1)} MB → ${(entry.bytes / 1048576).toFixed(1)} MB`);
}
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
