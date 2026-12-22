/** Aplicação: barra superior, navegação em dois níveis (grupos → telas, ver nav.ts) e modo engenharia. */
import { lazy, Suspense, useEffect, useRef, useState, type ComponentType, type LazyExoticComponent } from 'react';
import { UiContext, type ScreenId, type ToastOptions } from './uiContext';
import { replaceUndo, UNDO_MS } from './undo';
import { cmd, runner, useSim } from './store';
import { captureSession, restoreSession } from './session';
import { storage } from './storage';
import { fmtTime } from './format';
import { recorder } from './recorder';
import { Inspector } from './inspector/Inspector';
import { ProcedurePanel } from './components/Procedure';
import { opsBus } from './ops/opsBus';
import { link } from './link';
import { isPanelWindow, panelIndex } from './sync';
import { loadPersisted, savePersisted } from './persist';
import { NavBar } from './components/NavBar';
import { TopBar } from './components/TopBar';
import { visibleAlarms } from '../sim/systems/alarms';
import { AlarmBand } from './components/AlarmBand';
import { PresFloating } from './components/PresFloating';
import { presPlayer } from './presBuilder/player';
import { isScreenId, screenForKey, screenLabel } from './nav';
import { useGraphics } from './graphics';
import { installCollapsibleNotes } from './notes';
import { ScreenBoundary } from './components/ScreenBoundary';
import { loopGuard } from './loopGuard';
import { BUTTON_SELECTOR, classifyFocus, focusFromKeyboard, installFocusTracking, shortcutAction } from './keyFocus';

/**
 * Telas carregadas sob demanda: cada uma vira um arquivo separado no build, e a página inicial só baixa a tela aberta.
 * Depois da primeira tela, as demais são pré-carregadas em segundo plano (preloadScreens), para a troca de tela
 * numa apresentação não esperar pela rede.
 */
type ScreenModule = () => Promise<{ default: ComponentType }>;
const SCREEN_MODULES: Record<ScreenId, ScreenModule> = {
  pilotagem: () => import('./screens/PilotScreen').then((m) => ({ default: m.PilotScreen })),
  governo: () => import('./screens/HelmScreen').then((m) => ({ default: m.HelmScreen })),
  console: () => import('./screens/IntegratedConsoleScreen').then((m) => ({ default: m.IntegratedConsoleScreen })),
  sala: () => import('./screens/ControlRoomScreen').then((m) => ({ default: m.ControlRoomScreen })),
  apresentacao: () => import('./screens/PresentationScreen').then((m) => ({ default: m.PresentationScreen })),
  estudio: () => import('./screens/StudioScreen').then((m) => ({ default: m.StudioScreen })),
  mapa: () => import('./screens/TacticalMapScreen').then((m) => ({ default: m.TacticalMapScreen })),
  sonar: () => import('./screens/SonarScreen').then((m) => ({ default: m.SonarScreen })),
  armas: () => import('./screens/WeaponsScreen').then((m) => ({ default: m.WeaponsScreen })),
  sinalizacao: () => import('./screens/SignalsScreen').then((m) => ({ default: m.SignalsScreen })),
  energia: () => import('./screens/EnergyFlowScreen').then((m) => ({ default: m.EnergyFlowScreen })),
  comando: () => import('./screens/CommandCenter').then((m) => ({ default: m.CommandCenter })),
  sistemas: () => import('./screens/SystemsOverview').then((m) => ({ default: m.SystemsOverview })),
  lastro: () => import('./screens/BallastScreen').then((m) => ({ default: m.BallastScreen })),
  trim: () => import('./screens/TrimHeelScreen').then((m) => ({ default: m.TrimHeelScreen })),
  propulsao: () => import('./screens/PropulsionScreen').then((m) => ({ default: m.PropulsionScreen })),
  seguranca: () => import('./screens/SafetyScreen').then((m) => ({ default: m.SafetyScreen })),
  v3d: () => import('./screens/View3DScreen').then((m) => ({ default: m.View3DScreen })),
  modelos: () => import('./screens/ModelsScreen').then((m) => ({ default: m.ModelsScreen })),
  historico: () => import('./screens/HistoryScreen').then((m) => ({ default: m.HistoryScreen })),
  cenarios: () => import('./screens/ScenarioScreen').then((m) => ({ default: m.ScenarioScreen })),
  config: () => import('./screens/SettingsScreen').then((m) => ({ default: m.SettingsScreen })),
  auxiliares: () => import('./screens/AuxSystemsScreen').then((m) => ({ default: m.AuxSystemsScreen })),
  validacao: () => import('./screens/ValidationScreen').then((m) => ({ default: m.ValidationScreen })),
  ajuda: () => import('./screens/HelpScreen').then((m) => ({ default: m.HelpScreen })),
};

/** falha ao baixar o arquivo da tela: tenta de novo uma vez; persistindo, explica (site atualizado ou sem rede) */
const withRetry =
  (load: ScreenModule): ScreenModule =>
  () =>
    load().catch(() =>
      load().catch((ex: unknown) => {
        throw new Error(`não foi possível carregar o arquivo desta tela (${ex instanceof Error ? ex.message : String(ex)}). Se o site foi atualizado ou a rede caiu, recarregue a página (F5).`);
      }),
    );

const SCREENS = Object.fromEntries((Object.keys(SCREEN_MODULES) as ScreenId[]).map((id) => [id, lazy(withRetry(SCREEN_MODULES[id]))])) as Record<ScreenId, LazyExoticComponent<ComponentType>>;

/** baixa as outras telas sem pressa (ociosidade do navegador), uma por vez */
function preloadScreens(): void {
  const ids = Object.keys(SCREEN_MODULES) as ScreenId[];
  const idle = (fn: () => void) => (typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(fn, { timeout: 600 }) : setTimeout(fn, 200));
  const next = () => {
    const id = ids.shift();
    if (id)
      idle(
        () =>
          void SCREEN_MODULES[id]()
            .catch(() => undefined)
            .then(next),
      );
  };
  next();
}

/** aba de cada janela de tela (a janela de controle usa as preferências gerais) */
const PANEL_SCREEN_KEY = `tela${panelIndex}.screen`;

/** modo palco: a faixa de alarme continua visível, mas só quando há alarme */
function StageAlarm() {
  const e = useSim(4);
  return visibleAlarms(e.state).length ? <AlarmBand e={e} /> : null;
}

/** janela de tela sem a janela de controle aberta */
function PanelWait() {
  useSim(2);
  if (link.viewer?.connected) return null;
  return (
    <div className="visual-wait" style={{ position: 'fixed', zIndex: 60 }}>
      <b>Tela {panelIndex}: aguardando a janela de controle…</b>
      <span>Esta janela mostra a mesma simulação da janela principal do simulador (aberta no mesmo navegador). Abra o simulador e use “＋ Tela”, ou deixe as duas abertas.</span>
      {!link.viewer?.available && <span className="badge alarm">Este navegador não permite comunicação entre janelas (BroadcastChannel).</span>}
    </div>
  );
}

export function App() {
  const prefs = storage.getPrefs({ screen: 'pilotagem' as ScreenId, eng: false });
  const [screen, setScreen] = useState<ScreenId>(() => {
    const sc = isPanelWindow ? loadPersisted<ScreenId>(PANEL_SCREEN_KEY, 'mapa') : prefs.screen;
    return isScreenId(sc) ? sc : 'pilotagem';
  });
  const [eng, setEngState] = useState<boolean>(prefs.eng);
  const [inspect, setInspect] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ msg: string; action?: ToastOptions['action'] } | null>(null);
  const [showProcedure, setShowProcedure] = useState(false);
  // modo palco (F): sem barra nem navegação — só a tela, os alarmes e um botão para sair
  const [stage, setStage] = useState(false);
  const [resume, setResume] = useState(() => (isPanelWindow ? null : storage.getAutosave()));
  const topRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<number>(0);
  // opções de interface (Configurações › Aparência): alto contraste e selos de origem
  const gfx = useGraphics();

  const toast = (m: string, opts: ToastOptions = {}) => {
    setToastMsg({ msg: m, action: opts.action });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(null), opts.ms ?? 3500);
  };

  // pré-carrega as outras telas depois que a primeira apareceu
  useEffect(() => {
    const id = window.setTimeout(preloadScreens, 1500);
    return () => window.clearTimeout(id);
  }, []);

  // erro num laço por quadro (física, automações, sincronismo): aviso curto (loopGuard.ts)
  useEffect(() => loopGuard.subscribe((m) => toast(m, { ms: 8000 })), []);

  // troca da simulação inteira (reiniciar, carregar cenário…): mensagem com “Desfazer” (undo.ts)
  useEffect(() => {
    replaceUndo.onOffer = (o) =>
      toast(`${o.label} (pausado). A simulação anterior foi guardada.`, {
        ms: UNDO_MS,
        action: {
          label: '↶ Desfazer',
          run: () => {
            if (replaceUndo.undo()) toast('Simulação anterior restaurada (pausada). Pressione ▶ para continuar.');
            else toast('Não há mais o que desfazer (o prazo de 10 s passou).');
          },
        },
      });
    return () => {
      replaceUndo.onOffer = null;
    };
  }, []);
  const setEng = (v: boolean) => {
    setEngState(v);
    if (v) toast('Modo engenharia: clique em tanques, válvulas, bombas, lemes ou instrumentos.');
    else setInspect(null);
  };

  useEffect(() => {
    if (isPanelWindow) savePersisted(PANEL_SCREEN_KEY, screen);
    else storage.setPrefs({ screen, eng });
  }, [screen, eng]);

  useEffect(() => {
    // nome da tela na aba do navegador (ajuda a saber onde se está e a achar a janela certa)
    document.title = isPanelWindow ? `Tela ${panelIndex} — ${screenLabel(screen)}` : `${screenLabel(screen)} · SX-1 Simulador`;
  }, [screen]);

  // comandos recusados durante a reprodução de uma gravação
  useEffect(() => {
    let last = 0;
    recorder.onBlocked = (m) => {
      if (performance.now() - last > 4000) toast(m);
      last = performance.now();
    };
    return () => {
      recorder.onBlocked = null;
    };
  }, []);

  // alturas da barra superior e da navegação → posição e altura das telas (--topbar-h, --nav-h)
  useEffect(() => {
    const top = topRef.current;
    const nav = navRef.current;
    if (!top || !nav) return;
    const ro = new ResizeObserver(() => {
      document.documentElement.style.setProperty('--topbar-h', `${top.offsetHeight}px`);
      document.documentElement.style.setProperty('--nav-h', `${nav.offsetHeight}px`);
    });
    ro.observe(top);
    ro.observe(nav);
    return () => ro.disconnect();
  }, []);

  // apresentações do Estúdio: a etapa escolhe a tela; avisos curtos viram mensagens
  useEffect(() => {
    presPlayer.onScreen = (s) => setScreen(s === 'palco' ? 'estudio' : s);
    presPlayer.onNotice = (m) => toast(m);
    return () => {
      presPlayer.onScreen = null;
      presPlayer.onNotice = null;
    };
  }, []);

  // cliques na janela de visualização abrem os controles aqui
  useEffect(() => {
    if (!link.master) return;
    link.master.onPick = (p) => {
      setScreen('pilotagem');
      opsBus.select(p);
    };
  }, []);

  // salvamento automático
  useEffect(() => {
    if (isPanelWindow) return; // quem salva é a janela de controle
    const id = window.setInterval(() => {
      if (runner.running) storage.setAutosave(captureSession('Salvamento automático'));
    }, 20000);
    return () => window.clearInterval(id);
  }, []);

  // notas explicativas longas: duas linhas, abrem com clique/Enter (notes.ts)
  useEffect(() => installCollapsibleNotes(), []);
  // atalhos de teclado (valem também depois de um clique num botão; ver keyFocus.ts)
  useEffect(() => installFocusTracking(), []);
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement;
      if (screen === 'modelos') return;
      const focus = classifyFocus(t, focusFromKeyboard());
      if (shortcutAction(focus, ev.key) === 'nativo') return;
      // botão focado por clique: perde o foco antes de Espaço, senão o navegador repete o último clique
      const releaseButton = () => {
        if (focus === 'botao-mouse') (t.closest(BUTTON_SELECTOR) as HTMLElement | null)?.blur();
      };
      const s = runner.engine.state;
      const k = ev.key.toLowerCase();
      // apresentação do Estúdio: → / Page Down próxima, ← / Page Up anterior, Espaço pausa (controles remotos de slides)
      if (presPlayer.active && !presPlayer.ff && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
        const arrows = screen !== 'sala';
        if (ev.key === 'PageDown' || (arrows && ev.key === 'ArrowRight')) {
          ev.preventDefault();
          presPlayer.next(runner);
          return;
        }
        if (ev.key === 'PageUp' || (arrows && ev.key === 'ArrowLeft')) {
          ev.preventDefault();
          presPlayer.prev(runner);
          return;
        }
        if (k === ' ') {
          ev.preventDefault();
          releaseButton();
          presPlayer.pause(runner);
          return;
        }
      }
      // na sala de comando W/A/S/D andam (e Q/E ficam livres): os lemes vão pelos manches
      if (screen === 'sala' && 'wasdqe'.includes(k) && k.length === 1) return;
      if (k === ' ') {
        ev.preventDefault();
        releaseButton();
        runner.running = !runner.running;
        runner.notify();
      } else if (k === 'a' || k === 'd') cmd({ type: 'surface', id: 'rudder', angle: s.surfaces.rudder.cmd + (k === 'd' ? 5 : -5) });
      // W = lemes de ré a SUBIR, S = a DESCER (tecla de cima sobe, como as alavancas: para cima = subir)
      else if (k === 'w' || k === 's') cmd({ type: 'surface', id: 'stern', angle: s.surfaces.stern.cmd + (k === 'w' ? 5 : -5) });
      else if (k === 'q' || k === 'e') cmd({ type: 'surface', id: 'bow', angle: s.surfaces.bow.cmd + (k === 'e' ? 5 : -5) });
      else if (k === '+' || k === '=') cmd({ type: 'telegraph', rpm: s.propulsion.rpmCmd + 10 });
      else if (k === '-') cmd({ type: 'telegraph', rpm: s.propulsion.rpmCmd - 10 });
      else if (k === 'i') setEng(!eng);
      else if (k === 'f' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) setStage(!stage);
      else if (/^[0-8]$/.test(k)) {
        // o foco num botão da navegação ficaria marcado num grupo que não é mais o atual
        if (t?.closest?.('.nav2')) t.blur();
        setScreen(screenForKey(k) ?? screen);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const Screen = SCREENS[screen];

  return (
    <UiContext.Provider value={{ screen, setScreen, eng, setEng, inspect, setInspect, toast, showProcedure, setShowProcedure }}>
      <div className={`app scr-${screen} ${eng ? 'eng' : ''} ${gfx.uiContrast ? 'hi-contrast' : ''} ${gfx.hideKinds ? 'hide-kinds' : ''} ${stage ? 'stage' : ''}`}>
        <TopBar topRef={topRef} stage={stage} setStage={setStage} />
        <NavBar screen={screen} setScreen={setScreen} navRef={navRef} />
        {resume && (
          <div className="banner">
            <span>
              Sessão anterior encontrada (t = {fmtTime(resume.simTime)}, {new Date(resume.savedAt).toLocaleString('pt-BR')}).
            </span>
            <button
              className="btn"
              onClick={() => {
                try {
                  const r = restoreSession(resume);
                  toast(`Sessão carregada (pausada${r.resumed.length ? `; em andamento: ${r.resumed.join(', ')}` : ''}). Pressione ▶ para continuar.`);
                } catch (ex) {
                  toast('Não foi possível retomar: ' + (ex instanceof Error ? ex.message : String(ex)));
                }
                setResume(null);
              }}
            >
              Retomar
            </button>
            <button
              className="btn"
              onClick={() => {
                storage.clearAutosave();
                setResume(null);
              }}
            >
              Descartar
            </button>
          </div>
        )}
        <main className="main">
          <div className="screen">
            <ScreenBoundary label={`a tela “${screenLabel(screen)}”`} resetKey={screen}>
              <Suspense
                fallback={
                  <div className="screen-loading muted" style={{ padding: 24 }}>
                    Carregando a tela…
                  </div>
                }
              >
                <Screen />
              </Suspense>
            </ScreenBoundary>
          </div>
          {eng && inspect && (
            <ScreenBoundary label="o inspetor" resetKey={inspect}>
              <Inspector />
            </ScreenBoundary>
          )}
        </main>
        {showProcedure && (
          <div className="panel" style={{ position: 'fixed', left: 10, bottom: 10, width: 360, maxWidth: 'calc(100% - 20px)', maxHeight: '55vh', overflow: 'auto', zIndex: 40, boxShadow: '0 6px 24px rgba(0,0,0,0.5)' }}>
            <header>
              <h3>Procedimento guiado</h3>
              <button className="btn sm" onClick={() => setShowProcedure(false)}>
                ✕
              </button>
            </header>
            <div className="body">
              <ProcedurePanel />
            </div>
          </div>
        )}
        {stage && (
          <div className="stage-ctl">
            <StageAlarm />
            <button className="btn" onClick={() => setStage(false)} title="Sair do modo palco (F)">
              ✕ Sair do palco <kbd>F</kbd>
            </button>
          </div>
        )}
        {screen !== 'estudio' && <PresFloating onStage={() => setScreen('estudio')} />}
        {isPanelWindow && <PanelWait />}
        {toastMsg && (
          <div className="toast" role="status">
            <span>{toastMsg.msg}</span>
            {toastMsg.action && (
              <button
                className="btn sm"
                onClick={() => {
                  const a = toastMsg.action!;
                  setToastMsg(null);
                  a.run();
                }}
              >
                {toastMsg.action.label}
              </button>
            )}
          </div>
        )}
      </div>
    </UiContext.Provider>
  );
}
