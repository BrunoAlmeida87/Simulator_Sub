# Arquitetura e módulos

## Princípios

1. **Motor independente da interface.** `src/sim/` não importa React, DOM nem Three.js. Ele roda igual no navegador e no Node (testes).
2. **Estado físico central único.** `SimState` (`src/sim/core/state.ts`) é um objeto JSON com todo o estado dinâmico: corpo rígido, tanques, válvulas, bombas, energia, sensores, alarmes, registros e balanços. Salvar ou recuperar é serializar esse objeto junto com a configuração.
3. **Passo fixo determinístico.** `SimulationEngine.step()` avança `dt` (padrão de 0,02 s). O `SimRunner` converte tempo real × aceleração em número inteiro de passos, de modo que a sequência de passos não depende da taxa de quadros.
4. **Comandos como única entrada.** A interface envia `Command`s (`src/sim/commands.ts`), aplicados entre passos e registrados com o instante de simulação.
5. **Saídas derivadas recalculadas.** `SimOutputs` (forças por origem, massa, CG, momentos estáticos, flutuabilidade etc.) é recalculado a cada passo e não é salvo.

## Fluxo de um passo (`core/engine.ts`)

| # | Módulo | Arquivo | Lê | Escreve |
|---|---|---|---|---|
| 1 | Controle automático | `systems/autopilot.ts` | leituras de sensores | comandos dos lemes |
| 2 | Atuadores dos lemes | `systems/actuation.ts` | comandos, hidráulica | ângulos reais, consumo hidráulico |
| 3 | Mastros do snorkel e do periscópio | `systems/actuation.ts` | atitude, profundidade, hidráulica | tomada de ar disponível, posição do periscópio |
| 4 | Coletor de ar AP | `systems/hpAir.ts` | válvulas dos grupos | pressão do coletor |
| 5 | Tanques de lastro | `systems/ballast.ts` | pose, pressões, coletor | água/ar dos TLP, vazões |
| 6 | Compressor | `systems/hpAir.ts` | tomada de ar, energia | massa nas garrafas |
| 7 | Compensação, trim e banda | `systems/internalTanks.ts` | pose, pressão do mar, energia | massas de água, vazões, potência |
| 8 | Alagamento | `systems/actuation.ts` | pressão externa | água nos compartimentos |
| 9 | Planta hidráulica | `systems/actuation.ts` | consumo do passo, energia | pressão do acumulador |
| 10 | Propulsão | `systems/propulsion.ts` | velocidade, potência disponível | rotação, empuxo, torque, potência |
| 11 | Propriedades de massa | `physics/massProperties.ts` | todos os itens de peso | m, G, I |
| 12 | Corpo rígido 6-GL | `physics/dynamics.ts` | forças (hidrostática, hidrodinâmica, lemes, hélice, contato) | posição, atitude, velocidades |
| 13 | Saídas derivadas | `core/engine.ts` | estado | `SimOutputs` |
| 14 | Sensores e navegação | `systems/sensors.ts` | grandezas verdadeiras | leituras, posição estimada |
| 15 | Balanço elétrico | `systems/electrical.ts` | demandas de todas as cargas | SoC, tensão, geração, limite de propulsão |
| 16 | Alarmes | `systems/alarms.ts` | estado e saídas | alarmes ativos, registro |
| 17 | Balanços de verificação | `core/engine.ts` | registros (ledger) | erros de massa e energia |

Disponibilidade de energia e hidráulica: os consumidores usam o estado do barramento do passo anterior (atraso de 20 ms).

## Interligações (exemplos)

- **Suspiro aberto** → ar sai do TLP → água entra → **massa ↑** → (ρV − m) ↓ → aceleração vertical ↓ (6-GL).
- **Transferência de trim** → posição de G ↓ → momento de pesos → pitch de equilíbrio muda; a bomba consome energia proporcional a Δp·Q.
- **RPM ↑** → empuxo ↑ → velocidade ↑ → força nos lemes ∝ U² ↑ → resposta de rumo e profundidade mais rápida.
- **Perda de energia** → bombas param, motor sem torque, hidráulica perde pressão → lemes e válvulas imobilizados.
- **Diesel em operação** → combustível ↓ → água do mar entra no tanque compensado → massa ↑ → o submarino fica mais pesado.
- **Termoclina** → ρ aumenta com a profundidade → empuxo ↑ → o submarino "assenta" na camada.
- **Profundidade** → pressão ↑ → casco comprime (V ↓) → ar de um TLP parcialmente soprado comprime → empuxo ↓.

## Interface (`src/ui`)

- `store.ts`: instância única de `SimRunner` e hook `useSim(hz)`, que re-renderiza na taxa indicada e a cada comando.
- `main.tsx`: laço `requestAnimationFrame` → `runner.frame(dt_real)` + automações (demonstração, manobras, roteiros, apresentação, rota) + sincronismo. Cada parte roda isolada por `ui/loopGuard.ts`: uma exceção encerra só aquela parte (a física pausa; uma automação é interrompida), fica registrada no histórico (grupo Falhas) e aparece como aviso — o laço nunca para.
- `App.tsx`: as telas são carregadas sob demanda (`React.lazy`, um arquivo por tela no build) e pré-carregadas em segundo plano depois da primeira; cada tela fica dentro de `components/ScreenBoundary.tsx`, que transforma um erro de desenho num aviso local com "Tentar desenhar de novo" sem derrubar a barra superior, a faixa de alarme nem a simulação.
- `screens/`: a tela de pilotagem, as 7 telas principais e as telas complementares.
- `maneuvers.ts`: manobras rápidas (sequências de comandos condicionadas ao estado físico).
- `components/`: instrumentos SVG (fita de profundidade, rosa, atitude, mostradores, barras de ângulo), gráfico em canvas com cursor sincronizado, diagramas esquemáticos, decomposição de forças.
- `inspector/`: conteúdo do modo engenharia (função, variáveis, equações, previsões) para cada componente.
- `render3d/SubmarineScene.ts`: cena Three.js que apenas **lê** o estado, com interpolação de pose entre passos e origem flutuante. Câmeras, inclusive a fixa no mundo e os enquadramentos de apresentação.
- `render3d/Systems.ts`: tanques no corte (nível = volume simulado), tubulações, válvulas, bombas e partículas de escoamento acionadas pelas vazões do estado.
- `render3d/ForceArrows.ts`: vetores de peso, empuxo, resultante e forças hidrodinâmicas, a partir de `sim/forceVectors.ts` (função pura, testada).
- `render3d/SurfaceFx.ts`: esteira persistente (fixa no mundo), onda de proa, braços de Kelvin, rastro do hélice e jato dos suspiros.
- `render3d/Markers.ts`: boias com cabo de fundeio marcado a cada 10 m e marcadores de distância ao longo da derrota inicial.
- `render3d/layers.ts`: camadas visuais, o catálogo único `LAYER_INFO` (nomes e “marcar/desmarcar todas”) e a linguagem de cores comum a tanques, circuitos e forças; `ui/components/LayerPanel.tsx` é o painel de camadas reutilizado pelas telas.
- `sim/systems/compensationNetwork.ts`: vazão de cada trecho do circuito de compensação a partir do estado (conservação de massa no coletor) — usada pelo diagrama 2D e pelo corte 3D.
- `sim/systems/exhaust.ts`: caminho da descarga dos diesel-geradores (mastro × dispersores) derivado do estado, sem alterar a lógica dos geradores.
- `sim/traffic.ts`: tráfego marítimo adicional (cinemática em função do tempo, trechos validados contra o fundo simulado e entre si), comum ao mapa e à cena 3D.
- `render3d/DepthRefs.ts`: referências discretas de profundidade (faixas de partículas e sombra no fundo).
- `render3d/controlRoom/`: **sala de comando em primeira pessoa** (aba Sala de comando). `ControlRoomScene.ts` monta a sala (casco, consoles, periscópios, tubulações), a câmera em primeira pessoa, as colisões, a seleção pelo mouse e o agendamento de redesenho das telas; `panel.ts` é o painel em canvas com **regiões clicáveis**; `panels*.ts` desenham cada tela/face lendo o estado; `furniture.ts` e `textures.ts` são os modelos e as texturas procedurais; `stations.ts` descreve os postos. A cena **não** importa o executor nem aplica comandos: botões e controles montam `Command`s e os entregam a `RoomActions` (`actions.ts`), fornecidas por `ui/screens/ControlRoomScreen.tsx`, que os envia ao executor (histórico, gravação e sincronismo iguais aos das outras telas). Os testes desenham cada painel num contexto 2D falso e conferem que todo botão gera um comando válido.
- `ui/presBuilder/`: **Estúdio de apresentações**. `model.ts` (etapas como dados JSON: texto, formato, visualização, ações, gatilho, estado guardado; `normalizePresentation` valida qualquer arquivo), `variables.ts` (grandezas ao vivo para texto, mostradores e condições), `actions.ts` (catálogo de ações: campos do formulário, descrição e execução — as do submarino só emitem `Command`s com origem "apresentação"), `richText.ts` (marcação do texto), `player.ts` (execução fora do React: entra na etapa, dispara ações atrasadas, confere o gatilho, guarda o estado de entrada de cada etapa para voltar/repetir e avança acelerado pela física até uma etapa), `library.ts` (localStorage, importar/exportar, roteiro em texto) e `templates.ts` (modelos). A interface é `screens/StudioScreen.tsx`; o cartão (`components/PresCard.tsx`) é o mesmo no palco, sobre as outras telas (`PresFloating.tsx`) e na 2ª janela (via `sync.ts`, sem as notas).
- `ui/presentation.ts`, `ui/checklist.ts`, `ui/maneuvers.ts`, `ui/demo.ts`: situações prontas, estado inicial, antes × agora; checklist contínuo e persistente; etapas, comandos e resultado das manobras e da demonstração.

## Como adicionar um sistema (ex.: atmosfera interna, Fase 3)

1. Declarar parâmetros em `config/types.ts` e valores fictícios em `config/defaultVessel.ts`.
2. Acrescentar o estado em `core/state.ts` e a inicialização em `core/initialState.ts`.
3. Criar `systems/atmosfera.ts` com `update(cfg, state, ctx)`, que lê o que precisa (snorkel, energia) e escreve seu estado.
4. Chamar o módulo em `SimulationEngine.step()` na posição adequada. Se ele consumir energia, registrar a carga no mapa `demands`; se alterar massa, incluir o item em `computeMassProps` e no balanço (ledger).
5. Opcional: comandos em `commands.ts`, alarmes em `systems/alarms.ts`, canais em `history.ts`, painel na interface e caso em `validation/suite.ts`.

## Desempenho

Um passo custa cerca de 7 avaliações hidrostáticas (RK4 + saídas + rigidezes) de 100 fatias e 4 resoluções implícitas dos TLP. Medição de dez/2026 (com sonar integrado, ondas e sinalização): 1,2–1,7 ms por passo num núcleo, ou seja ~600–800 passos/s — cerca de ×12 a ×16 o tempo real; as maiores parcelas são o campo de ondas (`WaveField.sample`, ~25 %) e a acústica (perfil T/S/c, traçado de raios, FFT; ~20 %). Ver docs/ANALISE-MELHORIAS.md, item 8. Se a CPU não acompanhar, o executor descarta o excesso de tempo e sinaliza "tempo reduzido", sem perder estabilidade.

## Subsistema acústico integrado

`src/sonar/` separa ambiente/propagação, assinaturas, sensores, DSP, associação,
classificação, TMA, displays e visualização. `SimulationEngine.step()` chama a
integração após os sistemas físicos; `SimState.sonar` guarda medições, históricos,
cache, RNG independente e ecos pendentes. Comandos `sonar` usam a via registrada
existente e o sincronismo envia deltas. O motor não depende de React/Three.js.
O console lê somente medições; dados verdadeiros ficam no adaptador do mundo e
no diagnóstico opt-in. Veja [arquitetura e limites do sonar](SONAR.md).

### Estação visual de sonar e TMA

`SonarScreen` organiza plotagem, histórico, cascata e replay; o console original
foi preservado em `AdvancedSonarScreen`. `tma/plotModel` trabalha exclusivamente
com medições já recebidas, calcula posições estimadas e mantém a distinção entre
solução automática e hipótese manual. Hipóteses passam por `sonar/action:tma`,
ficam no `Track` e seguem a gravação, a sessão e o transporte incremental existente.
`PulseView` é somente um renderizador do snapshot do ping, com batimetria e modelo
leve do submarino; `PulseShell` desenha o envelope ilustrativo compartilhado com
a cena principal. Não há outro motor de simulação no painel. O replay local não
altera o agendamento de ecos, as medições ou o tempo físico.
