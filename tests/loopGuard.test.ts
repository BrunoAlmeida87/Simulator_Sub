/** Proteção dos laços por quadro (src/ui/loopGuard.ts): um erro numa parte não para as outras. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoopGuard } from '../src/ui/loopGuard';

describe('LoopGuard', () => {
  afterEach(() => vi.restoreAllMocks());

  it('isola a falha: as partes seguintes do quadro continuam rodando', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const g = new LoopGuard(() => 0);
    const ran: string[] = [];
    g.run('física', () => ran.push('física'));
    expect(
      g.run('demonstração', () => {
        throw new Error('quebrou');
      }),
    ).toBe(false);
    g.run('manobra', () => ran.push('manobra'));
    expect(ran).toEqual(['física', 'manobra']);
    expect(g.counts.get('demonstração')).toBe(1);
  });

  it('chama o encerramento da parte e avisa com a consequência', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const g = new LoopGuard(() => 0);
    const msgs: string[] = [];
    g.subscribe((m) => msgs.push(m));
    let stopped = false;
    g.run(
      'roteiro automático',
      () => {
        throw new Error('etapa inválida');
      },
      () => {
        stopped = true;
        return 'roteiro interrompido';
      },
    );
    expect(stopped).toBe(true);
    expect(msgs).toEqual(['Erro em roteiro automático: etapa inválida — roteiro interrompido']);
  });

  it('um erro em todo quadro não inunda a tela: um aviso a cada 5 s por origem', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    let now = 0;
    const g = new LoopGuard(() => now);
    const msgs: string[] = [];
    g.subscribe((m) => msgs.push(m));
    for (let i = 0; i < 300; i++) {
      now = i * 16; // ~4,8 s de quadros
      g.run('sincronismo entre janelas', () => {
        throw new Error('x');
      });
    }
    expect(msgs).toHaveLength(1);
    expect(err).toHaveBeenCalledTimes(1);
    now = 5000;
    g.run('sincronismo entre janelas', () => {
      throw new Error('x');
    });
    expect(msgs).toHaveLength(2);
    expect(g.counts.get('sincronismo entre janelas')).toBe(301);
  });

  it('falha no próprio encerramento não escapa do laço', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const g = new LoopGuard(() => 0);
    expect(() =>
      g.run(
        'apresentação',
        () => {
          throw new Error('a');
        },
        () => {
          throw new Error('b');
        },
      ),
    ).not.toThrow();
  });
});
