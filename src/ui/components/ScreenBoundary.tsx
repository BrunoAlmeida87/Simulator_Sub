/**
 * Contém um erro de desenho (renderização) de uma tela: sem isto, uma exceção em qualquer componente desmontava
 * o App inteiro (tela branca, sem barra superior nem faixa de alarme). A simulação roda fora do React e continua.
 * resetKey: ao mudar (ex.: troca de tela), o erro é esquecido e a área é desenhada de novo.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  /** o que deixou de ser desenhado, para a mensagem (ex.: “a tela Armas”) */
  label: string;
  resetKey?: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
  key?: string;
}

export class ScreenBoundary extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(`[SX-1] erro ao desenhar ${this.props.label}:`, error, info.componentStack);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="panel screen-fault" role="alert" style={{ margin: 16, maxWidth: 640 }}>
        <header>
          <h3>
            <span className="badge alarm">◆ Erro</span> Não foi possível desenhar {this.props.label}
          </h3>
        </header>
        <div className="body">
          <p>A simulação continua rodando normalmente; as outras telas podem ser usadas.</p>
          <p className="muted" style={{ fontFamily: 'monospace', fontSize: 12, wordBreak: 'break-word' }}>
            {error.message}
          </p>
          <button className="btn" onClick={() => this.setState({ error: null })}>
            Tentar desenhar de novo
          </button>
        </div>
      </div>
    );
  }
}
