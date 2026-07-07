import { useMemo, useState } from 'react';
import type { AuditPayload, AuditStatus } from '../pages/api/audit';

const SAMPLE_SNIPPETS = [
  { label: 'Crash path', value: 'mission_score / (z - 5)' },
  { label: 'Direct zeroable', value: 'routing_weight / active_agents' },
  { label: 'Secure literal', value: 'verified_score / 7 + trust_margin' },
] as const;

const EMPTY_REPORT: AuditPayload = {
  status: 'PARSE_ERROR',
  message: 'Audit endpoint returned an invalid payload shape.',
  counter_example: 'None',
  risk_count: 0,
  risks: [],
  telemetry: {
    engine: 'xvolvo-deterministic-js-guard',
    duration_ms: 0,
    snippet_bytes: 0,
    checks: [],
  },
};

const statuses: readonly AuditStatus[] = ['SECURE', 'CRASH', 'PARSE_ERROR', 'UNSUPPORTED'];

const isAuditPayload = (value: unknown): value is AuditPayload => {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  const telemetry = candidate.telemetry as Record<string, unknown> | undefined;

  return (
    typeof candidate.status === 'string' &&
    statuses.includes(candidate.status as AuditStatus) &&
    typeof candidate.message === 'string' &&
    typeof candidate.counter_example === 'string' &&
    typeof candidate.risk_count === 'number' &&
    Array.isArray(candidate.risks) &&
    typeof telemetry?.duration_ms === 'number' &&
    typeof telemetry.snippet_bytes === 'number' &&
    Array.isArray(telemetry.checks)
  );
};

const panelStyle = {
  background: 'linear-gradient(180deg, rgba(18,24,36,0.98), rgba(11,15,25,0.96))',
  border: '1px solid rgba(148,163,184,0.16)',
  borderRadius: 22,
  boxShadow: '0 28px 90px rgba(0,0,0,0.42)',
} as const;

export default function Dashboard() {
  const [code, setCode] = useState<string>(SAMPLE_SNIPPETS[0].value);
  const [report, setReport] = useState<AuditPayload | null>(null);
  const [executing, setExecuting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const canExecute = code.trim().length > 0 && !executing;
  const statusTone = useMemo(() => {
    if (!report) return { border: '#00F2FE', glow: 'rgba(0,242,254,0.10)', text: '#00F2FE', label: 'READY' };
    if (report.status === 'CRASH') return { border: '#EF4444', glow: 'rgba(239,68,68,0.12)', text: '#EF4444', label: 'CRASH TRAP' };
    if (report.status === 'SECURE') return { border: '#10B981', glow: 'rgba(16,185,129,0.12)', text: '#10B981', label: 'SECURE RUN' };
    return { border: '#F59E0B', glow: 'rgba(245,158,11,0.12)', text: '#F59E0B', label: 'INPUT ERROR' };
  }, [report]);

  const executeXVolvoAudit = async (): Promise<void> => {
    if (!canExecute) return;
    setExecuting(true);
    setReport(null);
    setError(null);

    try {
      const response = await fetch('/api/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code_snippet: code }),
      });
      const data: unknown = await response.json();

      setReport(isAuditPayload(data) ? data : EMPTY_REPORT);
      if (!response.ok) setError(`Audit request returned HTTP ${response.status}.`);
    } catch (caught) {
      setReport(EMPTY_REPORT);
      setError(caught instanceof Error ? caught.message : 'Unknown network failure.');
    } finally {
      setExecuting(false);
    }
  };

  const metrics = [
    { label: 'Mode', value: report ? statusTone.label : 'ARMED' },
    { label: 'Risks', value: String(report?.risk_count ?? 0) },
    { label: 'Bytes', value: String(report?.telemetry.snippet_bytes ?? code.length) },
    { label: 'Latency', value: report ? `${report.telemetry.duration_ms}ms` : '—' },
  ];

  return (
    <main
      style={{
        minHeight: '100vh',
        color: '#F8FAFC',
        padding: 32,
        background:
          'radial-gradient(circle at 20% 0%, rgba(0,242,254,0.16), transparent 32%), radial-gradient(circle at 85% 20%, rgba(16,185,129,0.12), transparent 28%), #0B0F19',
      }}
    >
      <section style={{ maxWidth: 1180, margin: '0 auto' }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', gap: 20, borderBottom: '1px solid rgba(148,163,184,0.14)', paddingBottom: 24 }}>
          <div>
            <strong style={{ color: '#00F2FE', fontSize: 30, letterSpacing: -1.5 }}>xvolvo AI</strong>
            <span style={{ marginLeft: 12, color: '#94A3B8', border: '1px solid #334155', padding: '4px 10px', borderRadius: 999 }}>deterministic safety core</span>
          </div>
          <span style={{ color: '#10B981', fontSize: 12, fontWeight: 900, letterSpacing: 1.8 }}>NO RECURSIVE LLM CALLS • ACTIVE</span>
        </header>

        <section style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.25fr) minmax(320px, 0.75fr)', gap: 24, marginTop: 34 }}>
          <div style={{ ...panelStyle, padding: 24 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, marginBottom: 18 }}>
              <div>
                <p style={{ color: '#00F2FE', fontSize: 12, fontWeight: 900, letterSpacing: 2, margin: 0 }}>FORMAL AUDIT CONSOLE</p>
                <h1 style={{ fontSize: 40, lineHeight: 1.05, margin: '10px 0 0' }}>Crash-proof agent logic before runtime.</h1>
              </div>
              <div style={{ alignSelf: 'start', color: statusTone.text, border: `1px solid ${statusTone.border}`, background: statusTone.glow, borderRadius: 999, padding: '8px 12px', fontWeight: 900, fontSize: 12 }}>
                {executing ? 'SOLVING…' : statusTone.label}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
              {SAMPLE_SNIPPETS.map((sample) => (
                <button
                  key={sample.label}
                  onClick={() => setCode(sample.value)}
                  type="button"
                  style={{ border: '1px solid rgba(148,163,184,0.18)', background: 'rgba(15,23,42,0.82)', color: '#CBD5E1', borderRadius: 999, padding: '8px 12px', cursor: 'pointer' }}
                >
                  {sample.label}
                </button>
              ))}
            </div>

            <textarea
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="Paste target code matrix here..."
              spellCheck={false}
              style={{ width: '100%', minHeight: 220, color: '#DDE7F5', background: 'rgba(2,6,23,0.62)', border: '1px solid rgba(148,163,184,0.14)', borderRadius: 16, outline: 0, resize: 'vertical', lineHeight: 1.75, padding: 18 }}
            />

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'center', marginTop: 16 }}>
              <span style={{ color: '#64748B', fontSize: 12 }}>AST isolation • SMT counter-example synthesis • bounded payload guard</span>
              <button
                onClick={executeXVolvoAudit}
                disabled={!canExecute}
                type="button"
                style={{ background: canExecute ? 'linear-gradient(135deg, #00F2FE, #10B981)' : '#334155', color: '#020617', border: 0, borderRadius: 12, padding: '13px 18px', fontWeight: 1000, cursor: canExecute ? 'pointer' : 'not-allowed', minWidth: 172 }}
              >
                {executing ? 'Executing…' : 'Run XVolvo Audit'}
              </button>
            </div>
          </div>

          <aside style={{ ...panelStyle, padding: 22, borderColor: statusTone.border, background: `linear-gradient(180deg, ${statusTone.glow}, rgba(11,15,25,0.96))` }}>
            <p style={{ color: '#94A3B8', fontSize: 12, fontWeight: 900, letterSpacing: 2, marginTop: 0 }}>LIVE TELEMETRY</p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              {metrics.map((metric) => (
                <div key={metric.label} style={{ background: 'rgba(2,6,23,0.54)', border: '1px solid rgba(148,163,184,0.12)', borderRadius: 16, padding: 14 }}>
                  <div style={{ color: '#64748B', fontSize: 11 }}>{metric.label}</div>
                  <strong style={{ color: metric.label === 'Mode' ? statusTone.text : '#F8FAFC', fontSize: 18 }}>{metric.value}</strong>
                </div>
              ))}
            </div>

            {error && <p style={{ color: '#F59E0B', fontSize: 13 }}>{error}</p>}

            <div style={{ marginTop: 18, background: 'rgba(0,0,0,0.32)', border: '1px solid rgba(148,163,184,0.12)', borderRadius: 16, padding: 16 }}>
              <div style={{ color: statusTone.text, fontWeight: 900, letterSpacing: 1.6, marginBottom: 8 }}>AUDIT OUTPUT</div>
              <p style={{ color: '#CBD5E1', minHeight: 44 }}>{report?.message ?? 'Waiting for deterministic payload execution.'}</p>
              <pre style={{ whiteSpace: 'pre-wrap', color: '#CBD5E1', margin: 0, fontSize: 12 }}>{report?.counter_example ?? 'Counter-example model will appear here.'}</pre>
            </div>
          </aside>
        </section>

        {report && report.risks.length > 0 && (
          <section style={{ ...panelStyle, marginTop: 24, padding: 22 }}>
            <h2 style={{ marginTop: 0, color: '#EF4444' }}>Crash vectors isolated</h2>
            <div style={{ display: 'grid', gap: 12 }}>
              {report.risks.map((risk) => (
                <div key={`${risk.variable}-${risk.value}-${risk.expression}`} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.24)', borderRadius: 14, padding: 14 }}>
                  <span>Denominator: <strong>{risk.expression}</strong></span>
                  <span>Counter input: <strong>{risk.variable} = {risk.value}</strong></span>
                  <span>Severity: <strong style={{ color: '#EF4444' }}>{risk.severity}</strong></span>
                </div>
              ))}
            </div>
          </section>
        )}
      </section>
    </main>
  );
}
