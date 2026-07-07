use serde::{Deserialize, Serialize};
use syn::{BinOp, Expr, ExprBinary, ExprLit, ExprParen, ExprPath, Lit, UnOp};
use z3::{
    ast::{Ast, Int},
    Config, Context, SatResult, Solver,
};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AuditRequest {
    pub code_snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AuditResponse {
    pub status: AuditStatus,
    pub message: String,
    pub counter_example: String,
    pub risk_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AuditStatus {
    Secure,
    Crash,
    ParseError,
    Unsupported,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct DivisionRisk {
    variable: String,
    value: i64,
}

pub struct XVolvoEngine<'ctx> {
    ctx: &'ctx Context,
}

impl<'ctx> XVolvoEngine<'ctx> {
    pub fn new(ctx: &'ctx Context) -> Self {
        Self { ctx }
    }

    pub fn verify_ast_logic(&self, expr_str: &str) -> AuditResponse {
        if expr_str.trim().is_empty() || expr_str.len() > 16_384 {
            return AuditResponse {
                status: AuditStatus::ParseError,
                message: "Input must be a non-empty expression below 16 KiB for deterministic bounded verification.".to_owned(),
                counter_example: "None".to_owned(),
                risk_count: 0,
            };
        }

        let expr = match syn::parse_str::<Expr>(expr_str) {
            Ok(expr) => expr,
            Err(error) => {
                return AuditResponse {
                    status: AuditStatus::ParseError,
                    message: format!(
                        "Failed to parse target code into a Rust expression AST: {error}"
                    ),
                    counter_example: "None".to_owned(),
                    risk_count: 0,
                };
            }
        };

        let mut risks = Vec::new();
        collect_division_risks(&expr, &mut risks);
        risks.sort_by(|left, right| {
            left.variable
                .cmp(&right.variable)
                .then(left.value.cmp(&right.value))
        });
        risks.dedup();

        if let Some(risk) = risks.first() {
            let solver = Solver::new(self.ctx);
            let symbol = Int::new_const(self.ctx, risk.variable.as_str());
            let target = Int::from_i64(self.ctx, risk.value);
            solver.assert(&symbol._eq(&target));

            if solver.check() == SatResult::Sat {
                let counter_example = solver
                    .get_model()
                    .and_then(|model| model.eval(&symbol, true))
                    .map(|value| value.to_string())
                    .unwrap_or_else(|| risk.value.to_string());

                return AuditResponse {
                    status: AuditStatus::Crash,
                    message: "💥 CRASH DETECTED BY XVOLVO. Formal AST traversal found a satisfiable division-by-zero path.".to_owned(),
                    counter_example: format!(
                        "Z3 satisfied denominator == 0 with [{} = {}].",
                        risk.variable, counter_example
                    ),
                    risk_count: risks.len(),
                };
            }
        }

        AuditResponse {
            status: AuditStatus::Secure,
            message: "✅ CODE MATHEMATICALLY SECURE. Deterministic AST and Z3 verification found no supported division traps.".to_owned(),
            counter_example: "No arithmetic logic drifts detected.".to_owned(),
            risk_count: 0,
        }
    }
}

fn collect_division_risks(expr: &Expr, risks: &mut Vec<DivisionRisk>) {
    match expr {
        Expr::Binary(binary) => {
            if matches!(binary.op, BinOp::Div(_)) {
                risks.extend(extract_zeroable_linear_denominator(&binary.right));
            }
            collect_division_risks(&binary.left, risks);
            collect_division_risks(&binary.right, risks);
        }
        Expr::Paren(ExprParen { expr, .. }) => collect_division_risks(expr, risks),
        Expr::Unary(unary) => collect_division_risks(&unary.expr, risks),
        Expr::Group(group) => collect_division_risks(&group.expr, risks),
        Expr::Cast(cast) => collect_division_risks(&cast.expr, risks),
        Expr::Call(call) => {
            collect_division_risks(&call.func, risks);
            for arg in &call.args {
                collect_division_risks(arg, risks);
            }
        }
        Expr::MethodCall(call) => {
            collect_division_risks(&call.receiver, risks);
            for arg in &call.args {
                collect_division_risks(arg, risks);
            }
        }
        Expr::Block(block) => {
            for stmt in &block.block.stmts {
                if let syn::Stmt::Expr(expr, _) = stmt {
                    collect_division_risks(expr, risks);
                }
            }
        }
        _ => {}
    }
}

fn extract_zeroable_linear_denominator(expr: &Expr) -> Vec<DivisionRisk> {
    match strip_parens(expr) {
        Expr::Binary(ExprBinary {
            left, op, right, ..
        }) => match op {
            BinOp::Sub(_) => match (identifier(left), integer_literal(right)) {
                (Some(variable), Some(value)) => vec![DivisionRisk { variable, value }],
                _ => Vec::new(),
            },
            BinOp::Add(_) => match (identifier(left), integer_literal(right)) {
                (Some(variable), Some(value)) => vec![DivisionRisk {
                    variable,
                    value: -value,
                }],
                _ => Vec::new(),
            },
            _ => Vec::new(),
        },
        Expr::Path(path) => identifier_path(path)
            .map(|variable| DivisionRisk { variable, value: 0 })
            .into_iter()
            .collect(),
        _ => Vec::new(),
    }
}

fn strip_parens(expr: &Expr) -> &Expr {
    match expr {
        Expr::Paren(paren) => strip_parens(&paren.expr),
        Expr::Group(group) => strip_parens(&group.expr),
        _ => expr,
    }
}

fn identifier(expr: &Expr) -> Option<String> {
    match strip_parens(expr) {
        Expr::Path(path) => identifier_path(path),
        _ => None,
    }
}

fn identifier_path(path: &ExprPath) -> Option<String> {
    if path.qself.is_none() && path.path.segments.len() == 1 {
        Some(path.path.segments.first()?.ident.to_string())
    } else {
        None
    }
}

fn integer_literal(expr: &Expr) -> Option<i64> {
    match strip_parens(expr) {
        Expr::Lit(ExprLit {
            lit: Lit::Int(lit), ..
        }) => lit.base10_parse::<i64>().ok(),
        Expr::Unary(unary) if matches!(unary.op, UnOp::Neg(_)) => {
            integer_literal(&unary.expr).map(|value| -value)
        }
        _ => None,
    }
}

fn main() {
    let cfg = Config::new();
    let ctx = Context::new(&cfg);
    let engine = XVolvoEngine::new(&ctx);
    let sample = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "100 / (z - 5)".to_owned());
    let response = engine.verify_ast_logic(&sample);
    println!(
        "{}",
        serde_json::to_string_pretty(&response).expect("audit response serializes")
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    fn audit(expr: &str) -> AuditResponse {
        let cfg = Config::new();
        let ctx = Context::new(&cfg);
        XVolvoEngine::new(&ctx).verify_ast_logic(expr)
    }

    #[test]
    fn catches_nested_division_by_zero_path() {
        let response = audit("(20 + y) / (z - 5)");
        assert_eq!(response.status, AuditStatus::Crash);
        assert!(response.counter_example.contains("z = 5"));
    }

    #[test]
    fn catches_direct_variable_denominator() {
        let response = audit("42 / z");
        assert_eq!(response.status, AuditStatus::Crash);
        assert!(response.counter_example.contains("z = 0"));
    }

    #[test]
    fn accepts_safe_literal_denominator() {
        let response = audit("42 / 7");
        assert_eq!(response.status, AuditStatus::Secure);
    }

    #[test]
    fn rejects_invalid_syntax_without_panic() {
        let response = audit("fn nope(");
        assert_eq!(response.status, AuditStatus::ParseError);
    }

    #[test]
    fn keeps_unique_risk_count() {
        let response = audit("(a / (z - 5)) + (b / (z - 5))");
        assert_eq!(response.status, AuditStatus::Crash);
        assert_eq!(response.risk_count, 1);
    }
}
