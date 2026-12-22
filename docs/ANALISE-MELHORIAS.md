# Análise de melhorias e refatoração — SX-1

Data: 22/12/2026 · Base: `main` em f3c5b13 (PR #56) · Nada foi alterado no código.

## Situação

Itens **1 a 5 feitos** (branch `claude/melhorias-robustez`):

| # | Resultado |
|---|---|
| 1 | `src/ui/loopGuard.ts`: cada parte do laço roda isolada; testado no navegador (automação com erro → encerrada com aviso, simulação continua) e em `tests/loopGuard.test.ts` |
| 2 | `ScreenBoundary` em volta da tela ativa, do inspetor e do app inteiro; testado no navegador com erro provocado e recuperação |
| 3 | `pool: 'threads'` + limite de 240 s: `npm test` passou de "1 falha + 5 erros, código 1" para 559/559, código 0 (~2 min). Testes rápido/completo separados **não** foram feitos: a causa real é o custo do passo (item 8) |
| 4 | Telas sob demanda + pré-carregamento: chunk principal de 1,71 MB → 0,81 MB (608 → 323 kB gzip), sem aviso de tamanho; `TransferControls` saiu de `TrimHeelScreen` para `components/` |
| 5 | `.blend` não entram mais em `dist/`; `carga.glb` 12,4 → 2,1 MB (meshopt, mesma geometria; `scripts/assets/otimizar_galeria.mjs`) |

## Números levantados

| Item | Valor |
|---|---|
| Código-fonte | 279 arquivos .ts/.tsx, ~68,6 mil linhas |
| Testes | 70 arquivos, 559 testes, ~8,2 mil linhas |
| `npm test` (máquina local, 12 núcleos) | **135 s, 1 falha + 5 erros** (timeouts); o CLAUDE.md fala em "~20 s" |
| `npm run build` | 42 s; OK, com aviso de chunk grande |
| Chunk principal `index-*.js` | **1,71 MB (608 kB gzip)**: todas as telas num só arquivo |
| Custo de um passo de física (dt 0,02 s) | **1,2–1,7 ms** → no máximo ~12–16× o tempo real num núcleo |
| Tipagem | `strict`, 0 `any`, 0 `@ts-ignore` |
| Camadas | `sim/` não importa nada de `ui/` nem de `render3d/` |

**Pontos fortes (manter):** física isolada da exibição, comandos centralizados em `applyCommand`, TypeScript estrito
e limpo, acesso ao `localStorage` protegido, Electron bem configurado (`sandbox`, `contextIsolation`), boa
bateria de validação física. Quase não há código duplicado: o detector encontrou poucos blocos repetidos.

---

## Matriz de prioridade

Impacto: A = alto, M = médio, B = baixo. Esforço: PP < 1 h · P = algumas horas · M = 1–2 dias · G = vários dias.

| # | Melhoria | Área | Impacto | Esforço |
|---|---|---|---|---|
| 1 | Proteger o laço principal contra exceções | Erros | A | PP |
| 2 | Error boundary por tela | Erros | A | P |
| 3 | Estabilizar e acelerar os testes | Testes | A | P |
| 4 | Carregar as telas sob demanda (code splitting) | Desempenho/build | A | P |
| 5 | Tirar os `.blend` de `public/` e otimizar `carga.glb` | Build | M | PP |
| 6 | Duplicações pequenas (TELEGRAPH, clamp, wrap, DEG) | Organização | B | PP |
| 7 | Atualizar o CLAUDE.md e adicionar `.prettierrc` | Organização | B | PP |
| 8 | Otimizar o passo da física (ondas e acústica) | Desempenho | A | M |
| 9 | Detectar NaN/∞ no estado da física | Erros | M | P |
| 10 | Um único relógio para o `useSim` | Desempenho | M | P |
| 11 | ESLint com regras de hooks do React | Qualidade | M | P |
| 12 | Limite do `localStorage` e validação de arquivos importados | Erros | M | M |
| 13 | Teste de fumaça com Playwright no CI | Testes | A | M |
| 14 | Dividir os arquivos gigantes | Arquitetura | M | G |
| 15 | Física num Web Worker | Desempenho | M | G |
| 16 | Ajustes no CI | Build | B | PP |

Ordem sugerida: **1 → 2 → 3 → 4 → 5** (ganhos rápidos, ~1 dia no total), depois **8, 9, 10, 11**, depois **13**;
14 e 15 de forma incremental, quando cada área for mexida.

---

## 1. Ganhos rápidos (alto impacto, pouco esforço)

### 1. Proteger o laço principal contra exceções — A / PP
Em `src/main.tsx:43-56`, o laço chama `runner.frame`, `demo.tick`, `maneuver.tick`, `checklist.tick`, `tours.tick`,
`presPlayer.tick`, `route.tick` e `link.master.tick` e só **depois** agenda o próximo `requestAnimationFrame`.
Uma exceção em qualquer um deles para a simulação **em silêncio e para sempre**: o relógio congela no meio da
apresentação e não aparece erro nenhum. O mesmo vale para o laço do `SyncViewer` (2ª janela e janelas de tela).
- **Correção:** agendar o `requestAnimationFrame` primeiro e isolar cada `tick` num `try/catch`. Em caso de erro:
  pausar a automação que falhou, registrar no histórico e mostrar um aviso (toast). A física continua.

### 2. Error boundary por tela — A / P
Não existe nenhum `componentDidCatch`/ErrorBoundary no projeto. Um erro de renderização em qualquer tela
(ex.: um valor `undefined` num cartão) **desmonta o App inteiro**: a tela fica branca, sem a barra superior e sem a
faixa de alarme.
- **Correção:** um `ScreenBoundary` em volta da tela ativa em `App.tsx` (e do conteúdo do `VisualApp`), com a
  mensagem, um botão "Recarregar esta tela" e a navegação ainda funcionando. A simulação roda fora do React e
  segue normalmente.

### 3. Estabilizar e acelerar os testes — A / P
Resultado local: **1 teste falhou** por estouro do limite de 60 s
(`compensationNetwork.test.ts` › "quantidade maior que o espaço do central…", 114 s) e houve
**5 erros `[vitest-worker]: Timeout calling "onTaskUpdate"`**. A soma dos testes é de ~1 730 s de CPU: vários
simulam minutos de tempo real (ex.: 77 s em `presentation`, 74 s em `weapons`, 72 s em `presBuilder`, 71 s em `coast`).
Com todos os workers em paralelo a máquina satura e os testes longos estouram o limite. No CI passa, mas
fica perto do limite: uma máquina mais lenta reprova um PR correto.
- **Correção imediata:** limitar o paralelismo no `vite.config.ts` (`poolOptions.forks.maxForks` ≈ metade dos
  núcleos) e dar limite próprio aos testes longos.
- **Correção melhor:** separar `npm test` (rápido, < 30 s, para o dia a dia) de `npm run test:full`
  (validação longa, roda no CI). A melhoria nº 8 também encurta todos esses testes.
- Corrigir no CLAUDE.md a duração informada (~20 s).

### 4. Carregar as telas sob demanda — A / P
`App.tsx` importa as 24 telas de forma estática. Por isso o chunk principal tem 1,7 MB (608 kB gzip), e Leaflet,
Estúdio, Armas, Sonar avançado, Laboratório acústico etc. são baixados e interpretados antes da primeira tela.
O `chunkSizeWarningLimit: 1200` foi aumentado e o aviso continua aparecendo. Isso afeta principalmente o site
no celular.
- **Correção:** `React.lazy` + `Suspense` para cada tela (as cenas 3D já são carregadas assim). Ganho esperado:
  chunk inicial bem abaixo de 1 MB. Cuidado: manter os efeitos colaterais de módulo (registro de automações em
  `main.tsx`) fora das telas carregadas sob demanda.

### 5. Tirar os `.blend` de `public/` e otimizar `carga.glb` — M / PP
- `public/models/*.blend` (6,3 MB: `sm39_exocet.blend` sozinho tem 5,4 MB) é copiado para `dist/`. Os arquivos
  estão no `.gitignore` e não vão para o site, mas **entram no executável Windows gerado localmente**
  (`npm run dist:win`). Mover as fontes do Blender para `assets/` ou `scripts/blender/fontes/`.
- `carga.glb` tem **12 MB** e é o maior arquivo do projeto, maior que todos os outros modelos juntos. Passar por
  `npm run modelo:otimizar` (meshopt/KTX2), como já foi feito com os modelos do SX-1.

### 6. Duplicações pequenas — B / PP
- `TELEGRAPH` está definido em `src/sim/telegraph.ts` **e** em `src/ui/components/Controls.tsx`; um teste confere que
  as duas cópias são iguais. É só importar de `sim/telegraph.ts`.
- `clamp` definido 6 vezes; `wrap180` 4; `wrap360` 4; `DEG = π/180` 6, apesar de `src/sim/core/math.ts` já exportar
  `clamp`, `lerp`, `wrap360`, `DEG`, `RAD`. Unificar em `math.ts` (e incluir `wrap180` lá).
- `SonarScreen` × `AdvancedSonarScreen` e `BridgeHud` × `RoomPeriscope` têm alguns blocos parecidos: conferir ao
  mexer nessas telas.

### 7. CLAUDE.md e Prettier — B / PP
- O CLAUDE.md manda manter `*_LAYER_KEYS` em 5 telas. Hoje todos são apenas apelidos de `SCENE_LAYER_KEYS`
  (`layers.ts:236`): remover os apelidos e a instrução.
- O Prettier é configurado só pela linha de comando (`--single-quote --print-width 220`). Um `.prettierrc` faria o
  editor aplicar sozinho a configuração certa, e um script `format:check` permitiria conferir.

---

## 2. Médio prazo

### 8. Otimizar o passo da física — A / M
Perfil de 6 000 passos no cenário "superfície":

| Função | % do tempo |
|---|---|
| `WaveField.sample` (`environment/waves.ts`) | **25,6 %** |
| `temperatureAt` + `soundSpeed` + `salinityAt` | ~9,3 % |
| `computeHydrostatics` | 4,0 % |
| FFT do sonar (`spectrum` + `peaks`) | 5,1 % |
| `traceRay` (acústica) | 2,8 % |

- **Ondas:** a cada passo, 100 seções × 24 componentes, cada uma com `exp`, `cos` e `sin`. Opções: calcular em
  ~25 estações e interpolar, ou usar recorrência de seno/cosseno ao longo do casco. O resultado físico precisa ser
  conferido com a validação (V…).
- **Acústica:** tabelar T(z), S(z) e c(z) a cada 1 m quando o ambiente muda (o laboratório acústico já faz isso em
  `sonar/lab/model.ts:182`) e rodar o traçado de raios e a FFT numa taxa menor, não a cada passo de 0,02 s.
- Ganho esperado: 30–50 % por passo. Isso permite acelerações maiores e reduz o tempo dos testes (nº 3).

### 9. Detectar NaN/∞ no estado — M / P
`engine.step()` não confere se o estado continua finito. Um NaN (ex.: divisão por zero num sistema novo) se espalha
pelo estado, pela 2ª janela e pelo salvamento automático. Esse salvamento então guarda uma sessão corrompida
(o projeto já precisa de `decodeNonFinite` para isso).
- **Correção:** depois de cada passo, conferir `pos`, `quat`, `vel` e `omega`. Se algum não for finito: voltar ao estado
  anterior, pausar, gerar um alarme "Instabilidade numérica" com o último comando aplicado e não gravar o salvamento automático.

### 10. Um único relógio para o `useSim` — M / P
São 53 componentes com `useSim(hz)`, cada um com o próprio `setInterval` (2 a 20 Hz). Trocar por um relógio
compartilhado com faixas por frequência (`useSyncExternalStore`) reduz os temporizadores, sincroniza os
redesenhos e garante que todos os componentes de um mesmo quadro leiam o mesmo instante da simulação.

### 11. ESLint com regras de hooks — M / P
Não há linter. Com telas de 700 a 1 700 linhas cheias de `useEffect`/`useCallback`, `react-hooks/exhaustive-deps`
pega closures desatualizadas (um erro comum: o botão usa um valor antigo). Configuração mínima:
`typescript-eslint` (recomendado) + `react-hooks`, inicialmente só com avisos e sem reformatar nada.

### 12. Limite do `localStorage` e validação de importação — M / M
- Salvamentos (até 12 sessões completas), salvamento automático a cada 20 s, gravações e a biblioteca de
  apresentações ficam todos no `localStorage` (~5 MB por site). Quando a cota acaba, `storage.write` devolve
  `false` e o salvamento automático (`App.tsx:181`) **falha sem aviso**.
  Correção: avisar uma vez quando a gravação falhar, mostrar o espaço usado em Configurações e, em seguida, passar
  gravações e sessões para IndexedDB.
- A importação de apresentações (`presBuilder/library.ts`, `actions.ts:1011`) usa `JSON.parse` com conversão de tipo
  direta. Um arquivo malformado pode quebrar o Estúdio ao reproduzir. Validar a estrutura ao importar, como
  `persistence.ts` já faz com `migrateSave`.

### 13. Teste de fumaça com Playwright no CI — A / M
Os testes rodam em ambiente `node`: nenhuma tela React é montada. Erros de renderização (ver nº 2) e erros de
console só aparecem no site publicado. Um teste Playwright no CI que abre cada tela (via `nav.ts`), espera e
falha se houver `pageerror`/`console.error` cobriria as 24 telas com pouco código. O CLAUDE.md já descreve esse
procedimento, só que manual.

---

## 3. Refatorações estruturais (fazer aos poucos)

### 14. Dividir os arquivos gigantes — M / G
| Arquivo | Linhas | Divisão sugerida |
|---|---|---|
| `render3d/SubmarineScene.ts` | 2 121 | câmeras/vistas · aplicação das camadas · `pick()` e rótulos · montagem do casco |
| `ui/screens/StudioScreen.tsx` | 1 705 | lista de etapas · editor de etapa · pré-visualização · biblioteca |
| `render3d/controlRoom/ControlRoomScene.ts` | 1 525 | movimento/colisão · seleção · orçamento de render |
| `sim/systems/weapons.ts` | 1 372 | sequência do tubo · corrida do torpedo · inimigos/combate |
| `ui/screens/WeaponsScreen.tsx` | 1 273 | já tem 10 blocos repetidos internos: extrair componentes de tubo/linha |

Não vale fazer como projeto separado: o risco de regressão é alto. A regra é dividir o arquivo quando uma
funcionalidade nova precisar mexer nele.

### 15. Física num Web Worker — M / G
Com 1,2–1,7 ms por passo, a física consome ~85 ms de CPU por segundo a 1× e o quadro inteiro (16 ms) a ~10×,
competindo com o Three.js. Um Worker liberaria a linha principal, mas mexe no `SimRunner`, nos `beforeStep`,
nas automações (`demo`, `tours`, `presPlayer`) e no `sync.ts`. **Só vale depois do nº 8**, se a aceleração ainda
for insuficiente.

### 16. Ajustes no CI — B / PP
- O workflow do Windows gera o instalador a cada push na `main`, rodando de novo toda a bateria de testes. Passar
  para `workflow_dispatch` ou para tags (`v*`) evita um job inteiro de Windows (testes + empacotamento) a cada publicação.
- Gerar relatório de cobertura (`vitest --coverage`) uma vez, para ver quais módulos de `ui/` e `render3d/` não
  têm teste nenhum.

---

## Como foi feita a análise
- Contagem de linhas, imports e padrões (`clamp`, `try/catch`, `JSON.parse`, `localStorage`, `useSim`, ErrorBoundary).
- Detector de blocos repetidos (janelas de 5 linhas normalizadas) em todo `src/`.
- `npm test` e `npm run build` completos, mais o relatório JSON do Vitest com a duração de cada teste.
- Medição do custo por passo em 3 cenários e perfil de CPU (`node --cpu-prof`) de 6 000 passos.
