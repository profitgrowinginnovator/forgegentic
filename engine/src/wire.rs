use serde::de::{MapAccess, Visitor};
use serde_json::{Value, value::RawValue};
use std::{collections::HashSet, fmt};

struct UniqueMembers;

impl<'de> Visitor<'de> for UniqueMembers {
    type Value = bool;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a JSON object")
    }

    fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<bool, M::Error> {
        let mut keys = HashSet::new();
        let mut valid = true;
        while let Some((key, value)) = map.next_entry::<String, &RawValue>()? {
            valid &= keys.insert(key) && unique(value).map_err(serde::de::Error::custom)?;
        }
        Ok(valid)
    }
}

fn unique(value: &RawValue) -> serde_json::Result<bool> {
    match value.get().as_bytes()[0] {
        b'{' => serde::Deserializer::deserialize_map(
            &mut serde_json::Deserializer::from_str(value.get()),
            UniqueMembers,
        ),
        b'[' => {
            for item in serde_json::from_str::<Vec<&RawValue>>(value.get())? {
                if !unique(item)? {
                    return Ok(false);
                }
            }
            Ok(true)
        }
        _ => Ok(true),
    }
}

pub fn evaluate_json(input: &[u8]) -> Value {
    // Parse first so trailing garbage, invalid UTF-8 and syntax errors take precedence.
    let Ok(parsed) = serde_json::from_slice::<Value>(input) else {
        return super::error("INVALID_JSON");
    };
    match serde_json::from_slice::<&RawValue>(input).and_then(unique) {
        Ok(true) => super::evaluate(&parsed),
        Ok(false) => super::error("INVALID_REQUEST"),
        Err(_) => super::error("INVALID_JSON"),
    }
}
