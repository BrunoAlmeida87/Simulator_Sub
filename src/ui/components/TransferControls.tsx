/** Comandos de transferência entre tanques (trim e banda): usado na tela Trim e nos grupos da Operação. */
import { useState } from 'react';
import { cmd } from '../store';
import { valveStatus, pumpStatus } from '../../sim/systems/components';
import type { SimulationEngine } from '../../sim/core/engine';
import type { TransferSystemConfig } from '../../sim/config/types';
import type { TransferState } from '../../sim/core/state';
import { RAD } from '../../sim/core/math';
import { fmt, fmtMass } from '../format';

export function TransferControls({ e, sys }: { e: SimulationEngine; sys: 'trim' | 'heel' }) {
  const c: TransferSystemConfig = e.vessel[sys];
  const st: TransferState = e.state[sys];
  const [kg, setKg] = useState(sys === 'trim' ? 500 : 300);
  const dirAB = st.direction.cmd < 0.5;
  const arm = sys === 'trim' ? c.tankA.center.x - c.tankB.center.x : c.tankB.center.y - c.tankA.center.y;
  const stiff = sys === 'trim' ? e.outputs.pitchStiffness : e.outputs.rollStiffness;
  const predAB = Math.atan((kg * 9.80665 * arm) / stiff) * RAD;
  const lblA = c.tankA.id;
  const lblB = c.tankB.id;
  const d = st.dosing;
  const VB = (v: typeof st.valveA, label: string, which: 'A' | 'B') => (
    <span className="row" style={{ gap: 4 }}>
      {label}: <span className={`badge ${valveStatus(v) === 'ABERTA' ? 'ok' : valveStatus(v) === 'FECHADA' ? 'off' : valveStatus(v) === 'TRAVADA' ? 'alarm' : 'warn'}`}>{valveStatus(v)}</span>
      <button className="btn sm" onClick={() => cmd({ type: 'valve', system: sys, valve: which, open: v.cmd < 0.5 })}>
        {v.cmd > 0.5 ? 'Fechar' : 'Abrir'}
      </button>
    </span>
  );
  return (
    <div className="col">
      <div className="row">
        {VB(st.valveA, lblA, 'A')}
        {VB(st.valveB, lblB, 'B')}
      </div>
      <div className="row">
        <span>Seletor de sentido:</span>
        <div className="seg">
          <button className={dirAB ? 'on' : ''} onClick={() => cmd({ type: 'direction', system: sys, dir: 'AtoB' })}>
            {lblA} → {lblB}
          </button>
          <button className={!dirAB ? 'on' : ''} onClick={() => cmd({ type: 'direction', system: sys, dir: 'BtoA' })}>
            {lblB} → {lblA}
          </button>
        </div>
        <span className="badge info">{st.direction.pos < 0.02 ? `${lblA}→${lblB}` : st.direction.pos > 0.98 ? `${lblB}→${lblA}` : 'EM TRÂNSITO'}</span>
      </div>
      <div className="row">
        <span>{c.pump.name}:</span>
        <span className={`badge ${st.pump.failed ? 'alarm' : st.pump.speed > 0.01 ? 'ok' : 'off'}`}>{pumpStatus(st.pump, e.state.electrical.energized)}</span>
        <button className="btn sm" onClick={() => cmd({ type: 'pump', system: sys, run: !st.pump.cmd })}>
          {st.pump.cmd ? 'Parar' : 'Partir'}
        </button>
        <span className="subtle mono">
          {(Math.abs(st.flow) * 1000).toFixed(1)} L/s · {(st.pump.power / 1e3).toFixed(1)} kW · Δp {(st.pump.dp / 1e5).toFixed(2)} bar
        </span>
      </div>
      {(st.pump.deadhead || st.pump.noSuction) && <span className="badge warn">Bomba sem fluxo (válvulas/seletor/tanque)</span>}
      <div className="subtle">
        A transferência redistribui água e conserva a massa total. Disponível A → B: {fmtMass(Math.max(0, Math.min(st.tankA.mass, c.tankB.capacity * 1025 - st.tankB.mass)))}; B → A:{' '}
        {fmtMass(Math.max(0, Math.min(st.tankB.mass, c.tankA.capacity * 1025 - st.tankA.mass)))}.
      </div>
      <div className="row">
        <b>Sequência:</b>
        <input type="number" aria-label="Quantidade a transferir (kg)" value={kg} min={10} step={50} onChange={(ev) => setKg(Number(ev.target.value))} /> kg
        <button className="btn" onClick={() => cmd({ type: 'dosing', system: sys, mode: 'transferir', kg, dir: 'AtoB' })}>
          {lblA} → {lblB}
        </button>
        <button className="btn" onClick={() => cmd({ type: 'dosing', system: sys, mode: 'transferir', kg, dir: 'BtoA' })}>
          {lblB} → {lblA}
        </button>
        <button className="btn warn" disabled={!d?.active} onClick={() => cmd({ type: 'dosingAbort', system: sys })}>
          Interromper
        </button>
      </div>
      {d && (
        <div className="subtle">
          Fase <b>{d.phase}</b>: {fmtMass(d.moved)} de {fmtMass(d.target)}. {d.message}
        </div>
      )}
      <div className="note">
        Previsão estática <span className="kind CALC">CALC</span>: transferir {fmtMass(kg)} {lblA}→{lblB} ⇒ Δ{sys === 'trim' ? 'θ' : 'φ'} ≈ <b className="mono">{fmt(predAB, 2)}°</b> (
        {sys === 'trim' ? 'proa para cima' : 'adernar para BE'}); sentido oposto ⇒ {fmt(-predAB, 2)}°. Rigidez {sys === 'trim' ? 'longitudinal' : 'transversal'}: {fmt(stiff / 1e6, 2)} MN·m/rad.
      </div>
    </div>
  );
}
