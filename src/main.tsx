import { graphics } from './ui/graphics';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/global.css';
import { App } from './ui/App';
import { VisualApp } from './ui/VisualApp';
import { runner } from './ui/store';
import { demo } from './ui/demo';
import { maneuver } from './ui/maneuvers';
import { checklist } from './ui/checklist';
import { tours } from './ui/tours';
import { isPanelWindow, isVisualWindow, SyncMaster, SyncViewer } from './ui/sync';
import { link } from './ui/link';
import { route } from './ui/routeNav';
import { presPlayer } from './ui/presBuilder/player';
import { loopGuard } from './ui/loopGuard';
import { ScreenBoundary } from './ui/components/ScreenBoundary';

if (isVisualWindow || isPanelWindow) {
  // janela de visualização ou de tela: não roda física, espelha a janela de controle
  // (a de tela envia à janela de controle tudo o que o operador fizer nela)
  link.viewer = new SyncViewer(runner, isPanelWindow);
  const loop = () => {
    // agenda o próximo quadro antes: um erro aqui não pode parar o espelhamento
    requestAnimationFrame(loop);
    loopGuard.run('espelhamento da janela', () => link.viewer!.frame());
  };
  requestAnimationFrame(loop);
} else {
  const syncAcousticTraffic = () => {
    const traffic = graphics.get().traffic;
    if (runner.engine.state.sonar?.settings.traffic !== traffic) runner.command({ type: 'sonar', action: 'settings', patch: { traffic } });
  };
  syncAcousticTraffic();
  graphics.subscribe(syncAcousticTraffic);
  runner.subscribe(() => graphics.set({ traffic: runner.engine.state.sonar?.settings.traffic ?? 0 }));
  runner.onEngineReplaced(() => {
    const sonar = runner.engine.state.sonar;
    // New scenarios retain the existing traffic preference; saved acoustic sessions restore theirs.
    if (sonar?.version === 0) syncAcousticTraffic();
    else graphics.set({ traffic: sonar?.settings.traffic ?? 0 });
  });
  link.master = new SyncMaster(runner);
  // laço principal: a física avança em passos fixos a partir do tempo real decorrido
  let last = performance.now();
  // cada parte roda isolada (loopGuard): um erro numa automação a encerra, mas a física e as demais continuam
  const stopped = (what: string, stop: () => void) => () => {
    stop();
    runner.engine.log(`⚠ ${what} interrompida por erro interno`, 'Falhas');
    return `${what} interrompida`;
  };
  const loop = (now: number) => {
    // agenda o próximo quadro antes: um erro neste quadro não pode congelar a simulação
    requestAnimationFrame(loop);
    const dt = (now - last) / 1000;
    last = now;
    // durante o avanço acelerado de uma apresentação, quem avança a física é o próprio avanço
    loopGuard.run(
      'física',
      () => {
        if (!presPlayer.ff) runner.frame(dt);
      },
      () => {
        runner.running = false;
        runner.engine.log('⚠ Simulação pausada por erro interno na física', 'Falhas');
        runner.notify();
        return 'simulação pausada';
      },
    );
    loopGuard.run(
      'demonstração',
      () => demo.tick(runner),
      stopped('Demonstração', () => demo.stop(runner)),
    );
    loopGuard.run(
      'manobra',
      () => maneuver.tick(runner),
      stopped('Manobra', () => maneuver.cancel(runner)),
    );
    loopGuard.run('checklist', () => checklist.tick(runner));
    loopGuard.run(
      'roteiro automático',
      () => tours.tick(runner, dt),
      stopped('Roteiro automático', () => tours.stop(runner)),
    );
    loopGuard.run(
      'apresentação',
      () => presPlayer.tick(runner, dt),
      stopped('Apresentação', () => presPlayer.stop(runner, 'interrompida por erro interno')),
    );
    loopGuard.run(
      'navegação por rota',
      () => route.tick(runner),
      stopped('Navegação por rota', () => route.stop(runner)),
    );
    loopGuard.run('sincronismo entre janelas', () => link.master!.tick());
  };
  requestAnimationFrame(loop);
}

// último recurso: um erro fora das telas (barra superior, navegação) mostra a mensagem em vez de uma página em branco
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ScreenBoundary label={isVisualWindow ? 'a janela de visualização' : 'o simulador'}>{isVisualWindow ? <VisualApp /> : <App />}</ScreenBoundary>
  </StrictMode>,
);
