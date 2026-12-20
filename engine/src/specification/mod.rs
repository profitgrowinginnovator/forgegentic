use ErrorKind::*;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet, VecDeque},
    path::{Path, PathBuf},
};

#[derive(Debug)]
pub struct Artifact {
    pub id: String,
    pub path: PathBuf,
    pub revision: u64,
    pub status: String,
    pub body: String,
    pub sha256: String,
}
#[derive(Debug)]
pub struct Diagnostic {
    pub kind: ErrorKind,
    pub path: PathBuf,
}
#[derive(Debug, PartialEq, Eq)]
pub enum ErrorKind {
    MalformedFrontMatter,
    DuplicateKey,
    InvalidMetadata,
    UnsafePath,
    DuplicateId,
    MissingTarget,
    InvalidEdge,
    DependencyCycle,
    InputTooLarge,
}
#[derive(Debug, PartialEq, Eq)]
pub enum ImpactLevel {
    Required,
    Suggested,
}
#[derive(Debug)]
pub struct Impact {
    pub id: String,
    pub level: ImpactLevel,
    pub reason_path: Vec<String>,
}

fn diagnostic(path: &Path, kind: ErrorKind) -> Diagnostic {
    Diagnostic {
        path: path.into(),
        kind,
    }
}

// Inspect decoded keys before serde_json can collapse duplicate object members.
struct Checked(bool);
impl<'de> serde::Deserialize<'de> for Checked {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        use serde::de::*;
        struct Keys;
        impl<'de> Visitor<'de> for Keys {
            type Value = Checked;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("JSON")
            }
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Checked, M::Error> {
                let mut seen = BTreeSet::new();
                let mut duplicate = false;
                while let Some((key, value)) = map.next_entry::<String, Checked>()? {
                    duplicate |= !seen.insert(key) || value.0;
                }
                Ok(Checked(duplicate))
            }
            fn visit_seq<S: SeqAccess<'de>>(self, mut seq: S) -> Result<Checked, S::Error> {
                let mut duplicate = false;
                while let Some(value) = seq.next_element::<Checked>()? {
                    duplicate |= value.0;
                }
                Ok(Checked(duplicate))
            }
            fn visit_str<E>(self, _: &str) -> Result<Checked, E> {
                Ok(Checked(false))
            }
            fn visit_bool<E>(self, _: bool) -> Result<Checked, E> {
                Ok(Checked(false))
            }
            fn visit_unit<E>(self) -> Result<Checked, E> {
                Ok(Checked(false))
            }
            fn visit_u64<E>(self, _: u64) -> Result<Checked, E> {
                Ok(Checked(false))
            }
            fn visit_i64<E>(self, _: i64) -> Result<Checked, E> {
                Ok(Checked(false))
            }
            fn visit_f64<E>(self, _: f64) -> Result<Checked, E> {
                Ok(Checked(false))
            }
        }
        d.deserialize_any(Keys)
    }
}

const LINKS: [&str; 6] = [
    "depends_on",
    "components",
    "verifies",
    "addresses",
    "implements",
    "criteria",
];
fn validate(m: &Value) -> bool {
    let required: &[&str] = match m["type"].as_str() {
        Some("vision") => &[],
        Some("epic") => &["parent", "priority"],
        Some("component") => &["parent"],
        Some("agent_role") => &["priority"],
        Some("user_story") => &[
            "parent",
            "priority",
            "depends_on",
            "components",
            "acceptance_ids",
        ],
        Some("test_case") => &["verifies", "criteria", "components"],
        Some("architecture_decision") => &["addresses"],
        Some("work_package") => &["role", "depends_on", "implements", "components", "priority"],
        _ => return false,
    };
    if !["schema_version", "id", "title", "revision", "status"]
        .iter()
        .chain(required)
        .all(|k| m.get(*k).is_some())
    {
        return false;
    }
    m.as_object()
        .unwrap()
        .iter()
        .all(|(key, v)| match key.as_str() {
            "schema_version" => v.as_u64() == Some(1),
            "type" => true,
            "id" => v.as_str().is_some_and(|s| {
                (2..=64).contains(&s.len())
                    && s.as_bytes()[0].is_ascii_uppercase()
                    && s.bytes()
                        .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'-')
            }),
            "title" => v
                .as_str()
                .is_some_and(|s| (1..=200).contains(&s.chars().count())),
            "revision" => v.as_u64().is_some_and(|n| n > 0),
            "status" => matches!(v.as_str(), Some("proposed" | "approved" | "retired")),
            "priority" => matches!(v.as_str(), Some("P0" | "P1" | "P2")),
            "parent" | "role" => v.is_string(),
            k if LINKS.contains(&k) || k == "acceptance_ids" => v.as_array().is_some_and(|a| {
                let mut seen = BTreeSet::new();
                a.iter().all(|item| {
                    item.as_str()
                        .is_some_and(|s| !s.is_empty() && seen.insert(s))
                })
            }),
            _ => false,
        })
}

#[derive(Debug)]
struct Node {
    artifact: Artifact,
    meta: Value,
}
pub fn parse_artifact(path: &Path, bytes: &[u8]) -> Result<Artifact, Diagnostic> {
    parse(path, bytes).map(|n| n.artifact)
}
fn parse(path: &Path, bytes: &[u8]) -> Result<Node, Diagnostic> {
    let err = |kind| diagnostic(path, kind);
    if !path.to_str().is_some_and(|s| {
        !s.contains(['\\', '\0'])
            && s.split('/').all(|p| {
                let drive_prefix =
                    p.as_bytes().get(1) == Some(&b':') && p.as_bytes()[0].is_ascii_alphabetic();
                !matches!(p, "" | "." | "..") && !drive_prefix
            })
    }) {
        return Err(err(UnsafePath));
    }
    if bytes.len() > 1 << 20 {
        return Err(err(InputTooLarge));
    }
    let malformed = || err(MalformedFrontMatter);
    let text = std::str::from_utf8(bytes).map_err(|_| malformed())?;
    let rest = text
        .strip_prefix("---\n")
        .or_else(|| text.strip_prefix("---\r\n"))
        .ok_or_else(malformed)?;
    let mut offset = 0;
    let fence = rest
        .split_inclusive('\n')
        .find(|line| {
            if matches!(*line, "---" | "---\n" | "---\r\n") {
                true
            } else {
                offset += line.len();
                false
            }
        })
        .ok_or_else(malformed)?;
    let json = &rest[..offset];
    if !json.trim_start().starts_with('{') {
        return Err(malformed());
    }
    if serde_json::from_str::<Checked>(json)
        .map_err(|_| malformed())?
        .0
    {
        return Err(err(DuplicateKey));
    }
    // Metadata is flat. Reject object-valued fields before Value interprets
    // special arbitrary-precision number keys as numeric literals.
    let fields: BTreeMap<String, &serde_json::value::RawValue> =
        serde_json::from_str(json).map_err(|_| malformed())?;
    if fields.values().any(|v| v.get().starts_with('{')) {
        return Err(err(InvalidMetadata));
    }
    let m: Value = serde_json::from_str(json).map_err(|_| err(InvalidMetadata))?;
    if !validate(&m) {
        return Err(err(InvalidMetadata));
    }
    let artifact = Artifact {
        id: m["id"].as_str().unwrap().into(),
        path: path.into(),
        revision: m["revision"].as_u64().unwrap(),
        status: m["status"].as_str().unwrap().into(),
        body: rest[offset + fence.len()..].into(),
        sha256: format!("{:x}", Sha256::digest(bytes)),
    };
    Ok(Node { artifact, meta: m })
}

impl Node {
    fn kind(&self) -> &str {
        self.meta["type"].as_str().unwrap()
    }
    fn refs(&self, key: &str) -> impl Iterator<Item = &str> {
        let value = &self.meta[key];
        value.as_str().into_iter().chain(
            value
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str),
        )
    }
    fn error(&self, kind: ErrorKind) -> Diagnostic {
        diagnostic(&self.artifact.path, kind)
    }
}

type Edges = BTreeMap<String, BTreeSet<String>>;
fn connect(edges: &mut Edges, from: &str, to: &str) {
    edges.entry(from.into()).or_default().insert(to.into());
}
#[derive(Debug, Default)]
pub struct Graph {
    nodes: BTreeMap<String, Node>,
    required: Edges,
    suggested: Edges,
}

impl Graph {
    pub fn build(inputs: &[(&Path, &[u8])]) -> Result<Self, Diagnostic> {
        if let Some((path, _)) = inputs.get(4096) {
            return Err(diagnostic(path, InputTooLarge));
        }
        let mut graph = Self::default();
        for &(path, bytes) in inputs {
            let node = parse(path, bytes)?;
            if graph.nodes.insert(node.artifact.id.clone(), node).is_some() {
                return Err(diagnostic(path, DuplicateId));
            }
        }
        graph.link()?;
        graph.check_cycles()?;
        Ok(graph)
    }
    pub fn replace(&mut self, inputs: &[(&Path, &[u8])]) -> Result<(), Diagnostic> {
        *self = Self::build(inputs)?;
        Ok(())
    }
    pub fn ids(&self) -> Vec<String> {
        self.nodes.keys().cloned().collect()
    }

    fn link(&mut self) -> Result<(), Diagnostic> {
        let mut covered = BTreeSet::new();
        for (id, node) in &self.nodes {
            for key in [
                "parent",
                "role",
                "depends_on",
                "components",
                "verifies",
                "addresses",
                "implements",
            ] {
                for dest in node.refs(key) {
                    let target = self
                        .nodes
                        .get(dest)
                        .ok_or_else(|| node.error(MissingTarget))?;
                    match (key, node.kind(), target.kind()) {
                        ("parent", "epic" | "component", "vision")
                        | ("parent", "user_story", "epic")
                        | ("role", "work_package", "agent_role") => {
                            connect(&mut self.suggested, dest, id)
                        }
                        ("depends_on", "user_story", "user_story")
                        | ("depends_on", "work_package", "work_package")
                        | ("implements", "work_package", "user_story") => {
                            connect(&mut self.required, dest, id)
                        }
                        ("verifies", "test_case", "user_story") => {
                            connect(&mut self.required, dest, id);
                            connect(&mut self.suggested, id, dest);
                        }
                        ("addresses", "architecture_decision", "user_story") => {
                            connect(&mut self.suggested, id, dest);
                            connect(&mut self.suggested, dest, id);
                        }
                        (
                            "components",
                            "user_story" | "test_case" | "work_package",
                            "component",
                        ) => {
                            connect(&mut self.suggested, id, dest);
                            connect(&mut self.suggested, dest, id);
                        }
                        _ => return Err(node.error(InvalidEdge)),
                    }
                }
            }
            if node.kind() != "user_story" && node.refs("acceptance_ids").next().is_some() {
                return Err(node.error(InvalidEdge));
            }
            for criterion in node.refs("criteria") {
                let mut matched = false;
                for story in node.refs("verifies") {
                    if self.nodes[story]
                        .refs("acceptance_ids")
                        .any(|c| c == criterion)
                    {
                        covered.insert((story, criterion));
                        matched = true;
                    }
                }
                if !matched {
                    return Err(node.error(InvalidEdge));
                }
            }
        }
        for (id, node) in &self.nodes {
            if node
                .refs("acceptance_ids")
                .any(|c| !covered.contains(&(id.as_str(), c)))
            {
                return Err(node.error(MissingTarget));
            }
        }
        Ok(())
    }

    // Parent types strictly decrease in depth. Only prerequisites can cycle.
    fn check_cycles(&self) -> Result<(), Diagnostic> {
        let mut done = BTreeSet::new();
        let mut active = BTreeSet::new();
        for root in self.nodes.keys() {
            let mut stack = vec![(root.as_str(), false)];
            while let Some((id, leaving)) = stack.pop() {
                if leaving {
                    active.remove(id);
                    done.insert(id);
                    continue;
                }
                if done.contains(id) {
                    continue;
                }
                if !active.insert(id) {
                    return Err(self.nodes[id].error(DependencyCycle));
                }
                stack.push((id, true));
                stack.extend(self.nodes[id].refs("depends_on").map(|dep| (dep, false)));
            }
        }
        Ok(())
    }

    pub fn impact(&self, previous: &Self) -> Vec<Impact> {
        use ImpactLevel::*;
        let mut result = BTreeMap::new();
        let mut queue = VecDeque::new();
        for id in self
            .nodes
            .keys()
            .chain(previous.nodes.keys())
            .collect::<BTreeSet<_>>()
        {
            if self.nodes.get(id).map(|n| &n.artifact.sha256)
                != previous.nodes.get(id).map(|n| &n.artifact.sha256)
            {
                queue.push_back(id.clone());
                result.insert(
                    id.clone(),
                    Impact {
                        id: id.clone(),
                        level: Required,
                        reason_path: vec![id.clone()],
                    },
                );
            }
        }
        // Sorted multi-source BFS visits shortest paths in lexical order.
        // Review suggestions stop at the immediate neighbor to avoid spreading
        // through shared components to otherwise unrelated stories.
        while let Some(id) = queue.pop_front() {
            let graph = if self.nodes.contains_key(&id) {
                self
            } else {
                previous
            };
            for (edges, required) in [(&graph.required, true), (&graph.suggested, false)] {
                for next in edges.get(&id).into_iter().flatten() {
                    if let Some(found) = result.get(next)
                        && (found.level == Required || !required)
                    {
                        continue;
                    }
                    let mut path = result[&id].reason_path.clone();
                    path.push(next.clone());
                    let level = if required {
                        queue.push_back(next.clone());
                        Required
                    } else {
                        Suggested
                    };
                    result.insert(
                        next.clone(),
                        Impact {
                            id: next.clone(),
                            level,
                            reason_path: path,
                        },
                    );
                }
            }
        }
        result.into_values().collect()
    }
}
