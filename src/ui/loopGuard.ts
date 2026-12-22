/**
 * Proteção dos laços por quadro (física, automações, sincronismo entre janelas).
 *
 * Uma exceção dentro de um laço de requestAnimationFrame interrompia o laço inteiro: a simulação congelava
 * sem nenhum aviso. Aqui cada parte roda isolada; se falhar, a parte é encerrada (quando possível),
 * o erro vai para o console e um aviso curto chega à interface (App mostra como mensagem).
 */
export type FaultListener = (message: string) => void;

/** intervalo mínimo entre avisos da mesma origem (um erro repetido a cada quadro não inunda a tela) */
const NOTIFY_GAP_MS = 5000;

export class LoopGuard {
  private listeners = new Set<FaultListener>();
  private lastNotice = new Map<string, number>();
  /** quantidade de falhas por origem (diagnóstico e testes) */
  readonly counts = new Map<string, number>();

  constructor(private now: () => number = () => Date.now()) {}

  subscribe(fn: FaultListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Executa fn; em caso de exceção, registra a falha e chama onError (ex.: parar a automação).
   * Retorna true se fn terminou sem erro.
   */
  run(label: string, fn: () => void, onError?: () => string | void): boolean {
    try {
      fn();
      return true;
    } catch (ex) {
      let consequence: string | void = undefined;
      try {
        consequence = onError?.();
      } catch (ex2) {
        console.error(`[SX-1] falha ao encerrar ${label}:`, ex2);
      }
      this.report(label, ex, consequence);
      return false;
    }
  }

  report(label: string, ex: unknown, consequence?: string | void): void {
    const count = (this.counts.get(label) ?? 0) + 1;
    this.counts.set(label, count);
    const t = this.now();
    const last = this.lastNotice.get(label);
    // erro que se repete a cada quadro: console e aviso no máximo a cada NOTIFY_GAP_MS
    if (last !== undefined && t - last < NOTIFY_GAP_MS) return;
    this.lastNotice.set(label, t);
    console.error(`[SX-1] falha em ${label}${count > 1 ? ` (${count}ª vez)` : ''}:`, ex);
    const detail = ex instanceof Error ? ex.message : String(ex);
    const message = `Erro em ${label}: ${detail}${consequence ? ` — ${consequence}` : ''}`;
    for (const l of this.listeners) {
      try {
        l(message);
      } catch {
        /* um ouvinte com erro não impede os outros */
      }
    }
  }
}

export const loopGuard = new LoopGuard();
