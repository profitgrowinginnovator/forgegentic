use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

mod wire;
pub use wire::evaluate_json;

fn error(code: &str) -> Value {
    json!({"version": 1, "error": {"code": code}})
}

fn exact(value: &Value, fields: &[&str]) -> bool {
    value.as_object().is_some_and(|object| {
        object.len() == fields.len() && fields.iter().all(|field| object.contains_key(*field))
    })
}

struct Step<'a> {
    id: &'a str,
    approval: bool,
    dependencies: Vec<&'a str>,
}

fn is_version_one(value: &Value) -> bool {
    let Some(number) = value.as_number() else {
        return false;
    };
    let spelling = number.to_string();
    let (mantissa, exponent) = spelling.split_once(['e', 'E']).unwrap_or((&spelling, "0"));
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    let digits = format!("{whole}{fraction}");
    let significant = digits.trim_start_matches('0').trim_end_matches('0');
    let trailing = digits.len() - digits.trim_end_matches('0').len();
    significant == "1"
        && exponent.parse::<i64>().ok() == Some(fraction.len() as i64 - trailing as i64)
}

fn parse_steps(request: &Value) -> Option<Vec<Step<'_>>> {
    let workflow = &request["workflow"];
    if !exact(request, &["version", "workflow", "decisions"])
        || !is_version_one(&request["version"])
        || !request["decisions"].is_object()
        || !exact(workflow, &["steps"])
    {
        return None;
    }
    let steps = workflow["steps"].as_array()?;
    if steps.is_empty() {
        return None;
    }
    steps
        .iter()
        .map(|step| {
            if !exact(step, &["id", "kind", "dependsOn"]) {
                return None;
            }
            let approval = match step["kind"].as_str()? {
                "task" => false,
                "approval" => true,
                _ => return None,
            };
            Some(Step {
                id: step["id"].as_str()?,
                approval,
                dependencies: step["dependsOn"]
                    .as_array()?
                    .iter()
                    .map(Value::as_str)
                    .collect::<Option<_>>()?,
            })
        })
        .collect()
}

pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"_-".contains(&byte))
}

/// Returns indices in stable topological order, or None for an invalid graph.
pub fn visit_order(ids: &[&str], dependencies: &[Vec<&str>]) -> Option<Vec<usize>> {
    if ids.len() != dependencies.len() {
        return None;
    }
    let indices: HashMap<_, _> = ids
        .iter()
        .enumerate()
        .map(|(index, id)| (*id, index))
        .collect();
    if indices.len() != ids.len() || ids.iter().any(|id| !valid_id(id)) {
        return None;
    }
    let mut children = vec![Vec::new(); ids.len()];
    let mut remaining = Vec::with_capacity(ids.len());
    for (index, prerequisites) in dependencies.iter().enumerate() {
        let mut seen = HashSet::new();
        for dependency in prerequisites {
            let parent = *indices.get(dependency)?;
            if !seen.insert(parent) {
                return None;
            }
            children[parent].push(index);
        }
        remaining.push(prerequisites.len());
    }
    let mut ready: std::collections::BTreeSet<_> = remaining
        .iter()
        .enumerate()
        .filter_map(|(index, count)| (*count == 0).then_some(index))
        .collect();
    let mut order = Vec::with_capacity(ids.len());
    while let Some(index) = ready.pop_first() {
        order.push(index);
        for &child in &children[index] {
            remaining[child] -= 1;
            if remaining[child] == 0 {
                ready.insert(child);
            }
        }
    }
    (order.len() == ids.len()).then_some(order)
}

/// Evaluates a parsed v1 request. Use evaluate_json for wire input.
pub fn evaluate(request: &Value) -> Value {
    let Some(steps) = parse_steps(request) else {
        return error("INVALID_REQUEST");
    };
    let ids: Vec<_> = steps.iter().map(|step| step.id).collect();
    let dependencies: Vec<_> = steps.iter().map(|step| step.dependencies.clone()).collect();
    let Some(order) = visit_order(&ids, &dependencies) else {
        return error("INVALID_WORKFLOW");
    };
    let decisions = request["decisions"].as_object().expect("validated object");
    let mut states = HashMap::new();
    let mut applied = 0;
    let mut events = Vec::new();
    for index in order {
        let step = &steps[index];
        let state = if step
            .dependencies
            .iter()
            .any(|id| matches!(states[id], "blocked" | "rejected"))
        {
            "blocked"
        } else if step.dependencies.iter().any(|id| states[id] != "succeeded") {
            "pending"
        } else if step.approval {
            match decisions.get(step.id) {
                None => "awaiting_approval",
                Some(value) => {
                    applied += 1;
                    match value.as_str() {
                        Some("approve") => "succeeded",
                        Some("reject") => "rejected",
                        _ => return error("INVALID_DECISION"),
                    }
                }
            }
        } else {
            "succeeded"
        };
        states.insert(step.id, state);
        if state != "pending" {
            events.push(json!({"seq": events.len() + 1, "stepId": step.id, "state": state}));
        }
    }
    if applied != decisions.len() {
        return error("INVALID_DECISION");
    }
    let status = if states.values().any(|state| *state == "awaiting_approval") {
        "waiting"
    } else if states.values().any(|state| *state == "rejected") {
        "rejected"
    } else {
        "completed"
    };
    let snapshots: Vec<_> = ids
        .iter()
        .map(|id| json!({"id": id, "state": states[id]}))
        .collect();
    json!({"version": 1, "status": status, "steps": snapshots, "events": events})
}
