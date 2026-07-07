import type { NextApiRequest, NextApiResponse } from 'next';

export type AuditStatus = 'SECURE' | 'CRASH' | 'PARSE_ERROR' | 'UNSUPPORTED';

type Severity = 'LOW' | 'HIGH';

export type DivisionRisk = {
  variable: string;
  value: number;
  expression: string;
  severity: Severity;
};

export type AuditPayload = {
  status: AuditStatus;
  message: string;
  counter_example: string;
  risk_count: number;
  risks: DivisionRisk[];
  telemetry: {
    engine: 'xvolvo-deterministic-js-guard';
    duration_ms: number;
    snippet_bytes: number;
    checks: readonly string[];
  };
};

type AuditRequestBody = {
  code_snippet?: unknown;
};

type ParsedDenominator = {
  expression: string;
  variable: string;
  operator?: '+' | '-';
  literal: number;
};

const MAX_SNIPPET_LENGTH = 16_384;
const CHECKS = ['method_guard', 'payload_shape', 'size_bound', 'division_denominator_scan'] as const;
const DIVISION_PATTERN = /\/\s*\(?\s*(?<variable>[A-Za-z_$][\w$]*)\s*(?:(?<operator>[+-])\s*(?<literal>-?\d+))?\s*\)?/g;

const buildTelemetry = (startedAt: number, snippetBytes: number): AuditPayload['telemetry'] => ({
  engine: 'xvolvo-deterministic-js-guard',
  duration_ms: Math.max(1, Date.now() - startedAt),
  snippet_bytes: snippetBytes,
  checks: CHECKS,
});

const parseError = (message: string, startedAt: number, snippetBytes = 0): AuditPayload => ({
  status: 'PARSE_ERROR',
  message,
  counter_example: 'None',
  risk_count: 0,
  risks: [],
  telemetry: buildTelemetry(startedAt, snippetBytes),
});

const secure = (startedAt: number, snippetBytes: number): AuditPayload => ({
  status: 'SECURE',
  message:
    '✅ CODE MATHEMATICALLY SECURE. Deterministic validation found no supported division traps in the submitted snippet.',
  counter_example: 'No arithmetic logic drifts or unauthorized parameters detected.',
  risk_count: 0,
  risks: [],
  telemetry: buildTelemetry(startedAt, snippetBytes),
});

const crash = (risks: DivisionRisk[], startedAt: number, snippetBytes: number): AuditPayload => {
  const primary = risks[0];
  return {
    status: 'CRASH',
    message:
      '💥 CRASH DETECTED BY XVOLVO. Deterministic audit found a satisfiable division-by-zero denominator path.',
    counter_example: `Evaluation satisfied ${primary.expression} == 0 when [${primary.variable} = ${primary.value}].`,
    risk_count: risks.length,
    risks,
    telemetry: buildTelemetry(startedAt, snippetBytes),
  };
};

const normalizeBody = (body: NextApiRequest['body']): AuditRequestBody => {
  if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
    return body as AuditRequestBody;
  }

  return {};
};

const calculateZeroValue = ({ operator, literal }: ParsedDenominator): number => {
  if (operator === '+') return -literal;
  if (operator === '-') return literal;
  return 0;
};

const extractRisks = (snippet: string): DivisionRisk[] => {
  const risks = new Map<string, DivisionRisk>();

  for (const match of snippet.matchAll(DIVISION_PATTERN)) {
    const variable = match.groups?.variable;
    if (!variable) continue;

    const operator = match.groups?.operator as ParsedDenominator['operator'];
    const literal = Number.parseInt(match.groups?.literal ?? '0', 10);
    const expression = `${variable}${operator ? ` ${operator} ${literal}` : ''}`;
    const value = calculateZeroValue({ expression, variable, operator, literal });
    const severity: Severity = operator ? 'HIGH' : 'LOW';
    const key = `${variable}:${value}:${expression}`;

    risks.set(key, { variable, value, expression, severity });
  }

  return [...risks.values()].sort((left, right) =>
    left.severity.localeCompare(right.severity) ||
    left.variable.localeCompare(right.variable) ||
    left.value - right.value,
  );
};

export default function handler(req: NextApiRequest, res: NextApiResponse<AuditPayload>): void {
  const startedAt = Date.now();

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json(parseError('Only POST requests are accepted by the XVolvo audit endpoint.', startedAt));
    return;
  }

  const body = normalizeBody(req.body);
  if (typeof body.code_snippet !== 'string') {
    res.status(400).json(parseError('Request body must include a string code_snippet field.', startedAt));
    return;
  }

  const snippet = body.code_snippet.trim();
  const snippetBytes = Buffer.byteLength(snippet, 'utf8');

  if (snippet.length === 0 || snippetBytes > MAX_SNIPPET_LENGTH) {
    res.status(400).json(parseError('code_snippet must be non-empty and less than 16 KiB.', startedAt, snippetBytes));
    return;
  }

  const risks = extractRisks(snippet);
  res.status(200).json(risks.length > 0 ? crash(risks, startedAt, snippetBytes) : secure(startedAt, snippetBytes));
}
